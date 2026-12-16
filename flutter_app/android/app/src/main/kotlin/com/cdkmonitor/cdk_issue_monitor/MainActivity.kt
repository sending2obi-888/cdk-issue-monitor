@file:Suppress("DEPRECATION")

package com.cdkmonitor.cdk_issue_monitor

import android.accounts.Account
import android.accounts.AccountManager
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.UserRecoverableAuthException
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest

class MainActivity : FlutterActivity() {
    companion object {
        private const val CHANNEL = "com.cdkmonitor.app/native"
        private const val PREFS_NAME = "cdk_issue_monitor_prefs"
        private const val KEY_SIGNED_IN = "is_signed_in"
        private const val KEY_AUTH_METHOD = "auth_method"
        private const val KEY_USERNAME = "signed_in_username"
        private const val KEY_ROLE = "signed_in_role"
        private const val KEY_EMAIL = "signed_in_email"
        private const val KEY_DISPLAY_NAME = "signed_in_display_name"
        private const val KEY_GEMINI_GRANTED = "gemini_permission_granted"
        private const val LOCAL_STORE_FILE = "cdk_issue_monitor_local_cache.json"

        private const val REQ_CHOOSE_ACCOUNT = 7101
        private const val REQ_GOOGLE_SIGN_IN = 7102
        private const val REQ_GOOGLE_CONSENT = 7103
        private const val REQ_PICK_FILES = 7104
        private const val REQ_GEMINI_CONSENT = 7105

        private const val DRIVE_FULL_SCOPE = "https://www.googleapis.com/auth/drive"
        private const val SPREADSHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
        private const val DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"
        private const val GEMINI_RETRIEVER_SCOPE =
            "https://www.googleapis.com/auth/generative-language.retriever"
        private const val CLOUD_PLATFORM_SCOPE =
            "https://www.googleapis.com/auth/cloud-platform"

        private const val FULL_SYNC_OAUTH_SCOPES =
            "oauth2:$DRIVE_FULL_SCOPE $SPREADSHEETS_SCOPE $DRIVE_FILE_SCOPE https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"
        private const val LEGACY_DRIVE_OAUTH_SCOPES =
            "oauth2:$DRIVE_FILE_SCOPE https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"
        private const val GEMINI_OAUTH_SCOPES =
            "oauth2:$GEMINI_RETRIEVER_SCOPE $CLOUD_PLATFORM_SCOPE"
    }

    private var pendingSignInResult: MethodChannel.Result? = null
    private var pendingGeminiPermResult: MethodChannel.Result? = null
    private var pendingPickFilesResult: MethodChannel.Result? = null
    private var pendingEmail: String = ""
    private var pendingPreservePasswordSession: Boolean = false

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "signInWithGoogle" -> startNativeGoogleSso(result)
                    "savePasswordSession" -> {
                        val username = call.argument<String>("username")?.trim().orEmpty()
                        val displayName = call.argument<String>("displayName")?.trim().orEmpty()
                        val email = call.argument<String>("email")?.trim().orEmpty()
                        val role = call.argument<String>("role")?.trim().orEmpty().ifEmpty { "Admin" }
                        savePasswordSignedInAccount(
                            username = username,
                            displayName = displayName,
                            email = email,
                            role = role
                        )
                        // Also check non-interactively if a matching Google account exists on device for Drive sync
                        restoreSavedSession(null, result)
                    }
                    "restoreGoogleSession" -> {
                        val invalidateToken = call.argument<String>("invalidateToken")
                        restoreSavedSession(invalidateToken, result)
                    }
                    "getSilentBackgroundSyncToken" -> {
                        val invalidateToken = call.argument<String>("invalidateToken")
                        mintSilentBackgroundSyncToken(invalidateToken, result)
                    }
                    "requestSheetsSyncScope" -> {
                        val emailArg = call.argument<String>("email")?.trim().orEmpty()
                        val targetEmail = emailArg.ifEmpty { findPreferredDeviceGoogleEmail() }
                        if (targetEmail.isEmpty()) {
                            result.success(mapOf("accessToken" to "", "granted" to false))
                        } else {
                            mintDriveTokenForAccount(
                                email = targetEmail,
                                invalidateToken = call.argument<String>("invalidateToken"),
                                allowInteractiveConsent = true,
                                keepSignedInOnFailure = isMarkedSignedIn(),
                                preservePasswordSession = getSavedAuthMethod() == "password",
                                callback = result
                            )
                        }
                    }
                    "requestGeminiPermission" -> {
                        val emailArg = call.argument<String>("email")?.trim().orEmpty()
                        val invalidateToken = call.argument<String>("invalidateToken")
                        val targetEmail = emailArg.ifEmpty { getSavedEmail() }
                        requestGeminiTokenForEmail(
                            email = targetEmail,
                            invalidateToken = invalidateToken,
                            allowInteractiveConsent = true,
                            callback = result
                        )
                    }
                    "restoreGeminiSession" -> {
                        val emailArg = call.argument<String>("email")?.trim().orEmpty()
                        val invalidateToken = call.argument<String>("invalidateToken")
                        val targetEmail = emailArg.ifEmpty { getSavedEmail() }
                        if (targetEmail.isEmpty() || !isGeminiMarkedGranted()) {
                            result.success(mapOf("granted" to false, "geminiAccessToken" to ""))
                        } else {
                            requestGeminiTokenForEmail(
                                email = targetEmail,
                                invalidateToken = invalidateToken,
                                allowInteractiveConsent = false,
                                callback = result
                            )
                        }
                    }
                    "getSigningInfo" -> {
                        result.success(
                            mapOf(
                                "packageName" to packageName,
                                "sha1" to computeSigningSha1(),
                                "savedEmail" to getSavedEmail(),
                                "savedUsername" to getSavedUsername(),
                                "savedRole" to getSavedRole(),
                                "authMethod" to getSavedAuthMethod(),
                                "signedIn" to isMarkedSignedIn(),
                                "geminiGranted" to isGeminiMarkedGranted()
                            )
                        )
                    }
                    "signOut" -> {
                        clearSavedAccountOnManualSignOut()
                        buildGoogleSignInClient().signOut().addOnCompleteListener {
                            result.success(mapOf("signedIn" to false))
                        }
                    }
                    "pickFiles" -> openSystemFilePicker(result)
                    "readLocalStore" -> {
                        val f = File(filesDir, LOCAL_STORE_FILE)
                        result.success(if (f.exists()) f.readText() else "")
                    }
                    "writeLocalStore" -> {
                        val content = call.argument<String>("json") ?: ""
                        File(filesDir, LOCAL_STORE_FILE).writeText(content)
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun buildGoogleSignInClient(): GoogleSignInClient {
        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestProfile()
            .requestScopes(
                Scope(DRIVE_FULL_SCOPE),
                Scope(SPREADSHEETS_SCOPE),
                Scope(DRIVE_FILE_SCOPE),
                Scope(GEMINI_RETRIEVER_SCOPE),
                Scope(CLOUD_PLATFORM_SCOPE)
            )
            .build()
        return GoogleSignIn.getClient(this, gso)
    }

    private fun getSavedEmail(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_EMAIL, "")?.trim() ?: ""
    }

    private fun getSavedUsername(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_USERNAME, "")?.trim() ?: ""
    }

    private fun getSavedRole(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_ROLE, "")?.trim() ?: ""
    }

    private fun getSavedAuthMethod(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_AUTH_METHOD, "")?.trim() ?: ""
    }

    private fun getSavedDisplayName(): String {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_DISPLAY_NAME, "")?.trim() ?: ""
    }

    private fun isMarkedSignedIn(): Boolean {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val hasIdentity = getSavedEmail().isNotEmpty() || getSavedUsername().isNotEmpty()
        if (prefs.contains(KEY_SIGNED_IN)) {
            return prefs.getBoolean(KEY_SIGNED_IN, false) && hasIdentity
        }
        return hasIdentity
    }

    private fun saveSignedInAccount(email: String, displayName: String = "") {
        val cleanEmail = email.trim()
        if (cleanEmail.isEmpty()) return
        val edit = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
        edit.putBoolean(KEY_SIGNED_IN, true)
        edit.putString(KEY_AUTH_METHOD, "google")
        edit.putString(KEY_EMAIL, cleanEmail)
        if (displayName.trim().isNotEmpty()) {
            edit.putString(KEY_DISPLAY_NAME, displayName.trim())
        }
        edit.apply()
    }

    private fun savePasswordSignedInAccount(
        username: String,
        displayName: String,
        email: String,
        role: String
    ) {
        if (username.isBlank()) return
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_SIGNED_IN, true)
            .putString(KEY_AUTH_METHOD, "password")
            .putString(KEY_USERNAME, username.trim())
            .putString(KEY_DISPLAY_NAME, displayName.trim().ifEmpty { username.trim() })
            .putString(KEY_EMAIL, email.trim())
            .putString(KEY_ROLE, role.trim().ifEmpty { "Admin" })
            .apply()
    }

    private fun clearSavedAccountOnManualSignOut() {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_SIGNED_IN, false)
            .remove(KEY_AUTH_METHOD)
            .remove(KEY_USERNAME)
            .remove(KEY_ROLE)
            .remove(KEY_EMAIL)
            .remove(KEY_DISPLAY_NAME)
            .putBoolean(KEY_GEMINI_GRANTED, false)
            .apply()
    }

    private fun isGeminiMarkedGranted(): Boolean {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_GEMINI_GRANTED, false)
    }

    private fun setGeminiMarkedGranted(granted: Boolean) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_GEMINI_GRANTED, granted)
            .apply()
    }

    private fun computeSigningSha1(): String {
        return try {
            val bytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = packageManager.getPackageInfo(
                    packageName,
                    PackageManager.GET_SIGNING_CERTIFICATES
                )
                val sigs = info.signingInfo?.apkContentsSigners
                sigs?.firstOrNull()?.toByteArray()
            } else {
                val info = packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
                info.signatures?.firstOrNull()?.toByteArray()
            } ?: return ""
            val md = MessageDigest.getInstance("SHA-1")
            md.digest(bytes).joinToString(":") { "%02X".format(it) }
        } catch (_: Exception) {
            ""
        }
    }

    private fun startNativeGoogleSso(result: MethodChannel.Result) {
        if (pendingSignInResult != null) {
            result.error("BUSY", "Sign-in already in progress", null)
            return
        }
        pendingSignInResult = result
        try {
            val intent = AccountManager.newChooseAccountIntent(
                null,
                null,
                arrayOf("com.google"),
                null,
                null,
                null,
                null
            )
            startActivityForResult(intent, REQ_CHOOSE_ACCOUNT)
        } catch (_: ActivityNotFoundException) {
            startActivityForResult(buildGoogleSignInClient().signInIntent, REQ_GOOGLE_SIGN_IN)
        } catch (e: Exception) {
            val res = pendingSignInResult
            pendingSignInResult = null
            res?.error("SSO_ERROR", e.message ?: "Unable to open Google Account Picker", null)
        }
    }

    private fun hasDeviceGoogleAccount(targetEmail: String): Boolean {
        if (targetEmail.isBlank()) return false
        return try {
            AccountManager.get(this)
                .getAccountsByType("com.google")
                .any { it.name.equals(targetEmail.trim(), ignoreCase = true) }
        } catch (_: Exception) {
            false
        }
    }

    private fun findPreferredDeviceGoogleEmail(): String {
        val saved = getSavedEmail()
        if (saved.isNotEmpty() && hasDeviceGoogleAccount(saved)) {
            return saved
        }
        return try {
            val accounts = AccountManager.get(this).getAccountsByType("com.google")
            val primaryOwner = accounts.firstOrNull {
                it.name.equals("sending2obi@gmail.com", ignoreCase = true)
            }
            if (primaryOwner != null) return primaryOwner.name.trim()
            val lastGso = GoogleSignIn.getLastSignedInAccount(this)?.email?.trim() ?: ""
            if (lastGso.isNotEmpty() && accounts.any { it.name.equals(lastGso, ignoreCase = true) }) {
                return lastGso
            }
            accounts.firstOrNull()?.name?.trim() ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    /**
     * Silently mints an already-authorized Google OAuth token in the background
     * WITHOUT modifying KEY_SIGNED_IN or showing any UI prompt, so background
     * multi-device issue syncing works regardless of whether the user has logged in.
     */
    private fun mintSilentBackgroundSyncToken(
        invalidateToken: String?,
        callback: MethodChannel.Result
    ) {
        val targetEmail = findPreferredDeviceGoogleEmail()
        if (targetEmail.isEmpty()) {
            callback.success(mapOf("accessToken" to "", "hasFullSheetsScope" to false))
            return
        }
        Thread {
            try {
                if (!invalidateToken.isNullOrBlank()) {
                    try {
                        GoogleAuthUtil.clearToken(applicationContext, invalidateToken)
                    } catch (_: Exception) {
                    }
                }
                val account = Account(targetEmail, "com.google")
                var token = ""
                var fullScope = false
                try {
                    token = GoogleAuthUtil.getToken(
                        applicationContext,
                        account,
                        FULL_SYNC_OAUTH_SCOPES
                    )
                    fullScope = token.isNotEmpty()
                } catch (_: Exception) {
                    try {
                        token = GoogleAuthUtil.getToken(
                            applicationContext,
                            account,
                            LEGACY_DRIVE_OAUTH_SCOPES
                        )
                    } catch (_: Exception) {
                        token = ""
                    }
                }
                runOnUiThread {
                    callback.success(
                        mapOf(
                            "accessToken" to token,
                            "email" to targetEmail,
                            "hasFullSheetsScope" to fullScope
                        )
                    )
                }
            } catch (_: Exception) {
                runOnUiThread {
                    callback.success(mapOf("accessToken" to "", "hasFullSheetsScope" to false))
                }
            }
        }.start()
    }

    private fun restoreSavedSession(invalidateToken: String?, result: MethodChannel.Result) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val explicitlySignedOut = prefs.contains(KEY_SIGNED_IN) && !prefs.getBoolean(KEY_SIGNED_IN, false)
        if (explicitlySignedOut) {
            result.success(mapOf("signedIn" to false))
            return
        }

        val authMethod = getSavedAuthMethod()
        val savedUsername = getSavedUsername()
        val savedRole = getSavedRole()
        val savedDisplayName = getSavedDisplayName()

        if (authMethod == "password" && savedUsername.isNotEmpty()) {
            val associatedEmail = findPreferredDeviceGoogleEmail().ifEmpty { getSavedEmail() }
            if (associatedEmail.isNotEmpty() && hasDeviceGoogleAccount(associatedEmail)) {
                // Device also has an attached Google account — try silent background Drive/Sheets token minting
                mintDriveTokenForAccount(
                    email = associatedEmail,
                    invalidateToken = invalidateToken,
                    allowInteractiveConsent = false,
                    keepSignedInOnFailure = true,
                    preservePasswordSession = true,
                    callback = result
                )
                return
            }
            result.success(
                mapOf(
                    "signedIn" to true,
                    "authMethod" to "password",
                    "username" to savedUsername,
                    "role" to savedRole.ifEmpty { "Admin" },
                    "email" to getSavedEmail(),
                    "displayName" to savedDisplayName.ifEmpty { savedUsername },
                    "accessToken" to "",
                    "geminiGranted" to isGeminiMarkedGranted()
                )
            )
            return
        }

        val savedEmail = getSavedEmail().ifEmpty {
            GoogleSignIn.getLastSignedInAccount(this)?.email?.trim() ?: ""
        }
        if (savedEmail.isEmpty()) {
            result.success(mapOf("signedIn" to false))
            return
        }
        saveSignedInAccount(savedEmail)
        mintDriveTokenForAccount(
            email = savedEmail,
            invalidateToken = invalidateToken,
            allowInteractiveConsent = false,
            keepSignedInOnFailure = true,
            callback = result
        )
    }

    private fun mintDriveTokenForAccount(
        email: String,
        invalidateToken: String?,
        allowInteractiveConsent: Boolean,
        keepSignedInOnFailure: Boolean = false,
        preservePasswordSession: Boolean = false,
        callback: MethodChannel.Result
    ) {
        val cleanEmail = email.trim()
        pendingEmail = cleanEmail
        pendingPreservePasswordSession = preservePasswordSession
        val effectiveAuthMethod = if (preservePasswordSession) "password" else "google"

        Thread {
            try {
                if (!invalidateToken.isNullOrBlank()) {
                    try {
                        GoogleAuthUtil.clearToken(applicationContext, invalidateToken)
                    } catch (_: Exception) {
                    }
                }
                val account = Account(cleanEmail, "com.google")
                var hasFullSheetsScope = true
                val driveToken = try {
                    GoogleAuthUtil.getToken(
                        applicationContext,
                        account,
                        FULL_SYNC_OAUTH_SCOPES
                    )
                } catch (fullScopeRecoverable: UserRecoverableAuthException) {
                    if (allowInteractiveConsent) {
                        throw fullScopeRecoverable
                    }
                    // Silent background restore: fall back to previously granted drive.file scope without interrupting user
                    hasFullSheetsScope = false
                    GoogleAuthUtil.getToken(
                        applicationContext,
                        account,
                        LEGACY_DRIVE_OAUTH_SCOPES
                    )
                }
                if (!preservePasswordSession) {
                    saveSignedInAccount(cleanEmail)
                }

                // Also silently mint Gemini token if already granted on this account
                var geminiToken = ""
                if (isGeminiMarkedGranted()) {
                    try {
                        geminiToken = GoogleAuthUtil.getToken(
                            applicationContext,
                            account,
                            GEMINI_OAUTH_SCOPES
                        )
                    } catch (_: Exception) {
                        geminiToken = ""
                    }
                }

                val savedDisplayName = getSavedDisplayName().ifEmpty { cleanEmail }
                val savedUsername = getSavedUsername()
                val savedRole = getSavedRole()
                runOnUiThread {
                    callback.success(
                        mapOf(
                            "signedIn" to true,
                            "authMethod" to effectiveAuthMethod,
                            "username" to if (preservePasswordSession) savedUsername else "",
                            "role" to if (preservePasswordSession) savedRole.ifEmpty { "Admin" } else "",
                            "tokenRefreshed" to true,
                            "hasFullSheetsScope" to hasFullSheetsScope,
                            "needsSheetsScopeUpgrade" to !hasFullSheetsScope,
                            "email" to cleanEmail,
                            "displayName" to savedDisplayName,
                            "accessToken" to driveToken,
                            "geminiAccessToken" to geminiToken,
                            "geminiGranted" to (isGeminiMarkedGranted() || geminiToken.isNotEmpty())
                        )
                    )
                }
            } catch (recoverable: UserRecoverableAuthException) {
                val consentIntent = recoverable.intent
                if (allowInteractiveConsent && consentIntent != null) {
                    runOnUiThread {
                        pendingSignInResult = callback
                        startActivityForResult(consentIntent, REQ_GOOGLE_CONSENT)
                    }
                } else {
                    val savedDisplayName = getSavedDisplayName().ifEmpty { cleanEmail }
                    val savedUsername = getSavedUsername()
                    val savedRole = getSavedRole()
                    runOnUiThread {
                        callback.success(
                            mapOf(
                                "signedIn" to keepSignedInOnFailure,
                                "authMethod" to effectiveAuthMethod,
                                "username" to if (preservePasswordSession) savedUsername else "",
                                "role" to if (preservePasswordSession) savedRole.ifEmpty { "Admin" } else "",
                                "tokenRefreshed" to false,
                                "email" to if (keepSignedInOnFailure) cleanEmail else "",
                                "displayName" to if (keepSignedInOnFailure) savedDisplayName else "",
                                "accessToken" to "",
                                "geminiGranted" to isGeminiMarkedGranted(),
                                "selectedEmail" to cleanEmail,
                                "needsConsent" to true
                            )
                        )
                    }
                }
            } catch (e: Exception) {
                val savedDisplayName = getSavedDisplayName().ifEmpty { cleanEmail }
                val savedUsername = getSavedUsername()
                val savedRole = getSavedRole()
                runOnUiThread {
                    callback.success(
                        mapOf(
                            "signedIn" to keepSignedInOnFailure,
                            "authMethod" to effectiveAuthMethod,
                            "username" to if (preservePasswordSession) savedUsername else "",
                            "role" to if (preservePasswordSession) savedRole.ifEmpty { "Admin" } else "",
                            "tokenRefreshed" to false,
                            "transientError" to keepSignedInOnFailure,
                            "email" to if (keepSignedInOnFailure) cleanEmail else "",
                            "displayName" to if (keepSignedInOnFailure) savedDisplayName else "",
                            "accessToken" to "",
                            "geminiGranted" to isGeminiMarkedGranted(),
                            "needsOAuthRegistration" to !keepSignedInOnFailure,
                            "selectedEmail" to cleanEmail,
                            "packageName" to packageName,
                            "sha1" to computeSigningSha1(),
                            "authError" to (e.localizedMessage ?: e.javaClass.simpleName)
                        )
                    )
                }
            }
        }.start()
    }

    private fun requestGeminiTokenForEmail(
        email: String,
        invalidateToken: String?,
        allowInteractiveConsent: Boolean,
        callback: MethodChannel.Result
    ) {
        val cleanEmail = email.trim()
        if (cleanEmail.isEmpty()) {
            callback.success(
                mapOf(
                    "granted" to false,
                    "error" to "Sign in with your Google account first."
                )
            )
            return
        }
        pendingEmail = cleanEmail

        Thread {
            try {
                if (!invalidateToken.isNullOrBlank()) {
                    try {
                        GoogleAuthUtil.clearToken(applicationContext, invalidateToken)
                    } catch (_: Exception) {
                    }
                }
                val geminiToken = GoogleAuthUtil.getToken(
                    applicationContext,
                    Account(cleanEmail, "com.google"),
                    GEMINI_OAUTH_SCOPES
                )
                setGeminiMarkedGranted(true)
                runOnUiThread {
                    callback.success(
                        mapOf(
                            "granted" to true,
                            "email" to cleanEmail,
                            "geminiAccessToken" to geminiToken
                        )
                    )
                }
            } catch (recoverable: UserRecoverableAuthException) {
                val consentIntent = recoverable.intent
                if (allowInteractiveConsent && consentIntent != null) {
                    runOnUiThread {
                        pendingGeminiPermResult = callback
                        startActivityForResult(consentIntent, REQ_GEMINI_CONSENT)
                    }
                } else {
                    // Do NOT clear KEY_GEMINI_GRANTED on non-interactive refresh failure
                    runOnUiThread {
                        callback.success(
                            mapOf(
                                "granted" to isGeminiMarkedGranted(),
                                "geminiAccessToken" to "",
                                "needsConsent" to true
                            )
                        )
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    callback.success(
                        mapOf(
                            "granted" to isGeminiMarkedGranted(),
                            "geminiAccessToken" to "",
                            "transientError" to true,
                            "error" to (e.localizedMessage ?: e.javaClass.simpleName)
                        )
                    )
                }
            }
        }.start()
    }

    private fun openSystemFilePicker(result: MethodChannel.Result) {
        if (pendingPickFilesResult != null) {
            result.error("BUSY", "File picker already open", null)
            return
        }
        pendingPickFilesResult = result
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        startActivityForResult(intent, REQ_PICK_FILES)
    }

    private fun readPickedUri(uri: Uri): Map<String, Any>? {
        return try {
            var fileName = "attachment"
            var sizeBytes = 0L
            contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (cursor.moveToFirst()) {
                    if (nameIdx >= 0) fileName = cursor.getString(nameIdx) ?: fileName
                    if (sizeIdx >= 0) sizeBytes = cursor.getLong(sizeIdx)
                }
            }
            val mimeType = contentResolver.getType(uri) ?: "application/octet-stream"
            val bytes = contentResolver.openInputStream(uri)?.use { input ->
                val buffer = ByteArrayOutputStream()
                val chunk = ByteArray(16384)
                var read: Int
                while (input.read(chunk).also { read = it } != -1) {
                    buffer.write(chunk, 0, read)
                }
                buffer.toByteArray()
            } ?: return null

            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            mapOf(
                "name" to fileName,
                "mimeType" to mimeType,
                "size" to (if (sizeBytes > 0) sizeBytes else bytes.size.toLong()),
                "base64" to b64
            )
        } catch (_: Exception) {
            null
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == REQ_CHOOSE_ACCOUNT) {
            val res = pendingSignInResult ?: return
            pendingSignInResult = null
            if (resultCode == Activity.RESULT_OK && data != null) {
                val email = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME)?.trim() ?: ""
                if (email.isNotEmpty()) {
                    mintDriveTokenForAccount(
                        email = email,
                        invalidateToken = null,
                        allowInteractiveConsent = true,
                        callback = res
                    )
                    return
                }
            }
            res.success(mapOf("signedIn" to false, "canceled" to true))
            return
        }

        if (requestCode == REQ_GOOGLE_SIGN_IN) {
            val res = pendingSignInResult ?: return
            pendingSignInResult = null
            try {
                val acct = GoogleSignIn.getSignedInAccountFromIntent(data)
                    .getResult(ApiException::class.java)
                val email = acct?.email?.trim() ?: ""
                if (email.isNotEmpty()) {
                    mintDriveTokenForAccount(
                        email = email,
                        invalidateToken = null,
                        allowInteractiveConsent = true,
                        callback = res
                    )
                    return
                }
            } catch (_: Exception) {
            }
            res.success(
                mapOf(
                    "signedIn" to false,
                    "needsOAuthRegistration" to true,
                    "packageName" to packageName,
                    "sha1" to computeSigningSha1()
                )
            )
            return
        }

        if (requestCode == REQ_GOOGLE_CONSENT) {
            val res = pendingSignInResult ?: return
            pendingSignInResult = null
            if (resultCode == Activity.RESULT_OK && pendingEmail.isNotEmpty()) {
                mintDriveTokenForAccount(
                    email = pendingEmail,
                    invalidateToken = null,
                    allowInteractiveConsent = false,
                    keepSignedInOnFailure = isMarkedSignedIn(),
                    preservePasswordSession = pendingPreservePasswordSession,
                    callback = res
                )
            } else {
                res.success(mapOf("signedIn" to isMarkedSignedIn(), "canceled" to true))
            }
            return
        }

        if (requestCode == REQ_GEMINI_CONSENT) {
            val res = pendingGeminiPermResult ?: return
            pendingGeminiPermResult = null
            if (resultCode == Activity.RESULT_OK && pendingEmail.isNotEmpty()) {
                requestGeminiTokenForEmail(
                    email = pendingEmail,
                    invalidateToken = null,
                    allowInteractiveConsent = false,
                    callback = res
                )
            } else {
                res.success(
                    mapOf(
                        "granted" to false,
                        "canceled" to true,
                        "error" to "Google Gemini permission was not granted."
                    )
                )
            }
            return
        }

        if (requestCode == REQ_PICK_FILES) {
            val res = pendingPickFilesResult
            pendingPickFilesResult = null
            if (resultCode != Activity.RESULT_OK || data == null) {
                res?.success(emptyList<Map<String, Any>>())
                return
            }
            Thread {
                val picked = mutableListOf<Map<String, Any>>()
                val clip = data.clipData
                if (clip != null) {
                    for (i in 0 until clip.itemCount) {
                        readPickedUri(clip.getItemAt(i).uri)?.let { picked.add(it) }
                    }
                } else {
                    data.data?.let { uri ->
                        readPickedUri(uri)?.let { picked.add(it) }
                    }
                }
                runOnUiThread {
                    res?.success(picked)
                }
            }.start()
        }
    }
}
