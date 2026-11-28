@file:Suppress("DEPRECATION")

package com.cdkmonitor.cdk_issue_monitor

import android.accounts.Account
import android.accounts.AccountManager
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.UserRecoverableAuthException
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream
import java.io.File

class MainActivity : FlutterActivity() {
    companion object {
        private const val CHANNEL = "com.cdkmonitor.app/native"
        private const val PREFS_NAME = "cdk_issue_monitor_prefs"
        private const val KEY_EMAIL = "signed_in_email"
        private const val LOCAL_STORE_FILE = "cdk_issue_monitor_local_cache.json"

        private const val REQ_CHOOSE_ACCOUNT = 7101
        private const val REQ_GOOGLE_CONSENT = 7102
        private const val REQ_PICK_FILES = 7103

        private const val OAUTH_SCOPES =
            "oauth2:https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/spreadsheets"
    }

    private var pendingSignInResult: MethodChannel.Result? = null
    private var pendingPickFilesResult: MethodChannel.Result? = null
    private var pendingEmail: String = ""

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "signInWithGoogle" -> startNativeGoogleSso(result)
                    "restoreGoogleSession" -> restoreSavedSession(result)
                    "signOut" -> {
                        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                            .edit()
                            .remove(KEY_EMAIL)
                            .apply()
                        result.success(mapOf("signedIn" to false))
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
        } catch (e: Exception) {
            val res = pendingSignInResult
            pendingSignInResult = null
            res?.error("SSO_ERROR", e.message ?: "Unable to open Google Account Picker", null)
        }
    }

    private fun restoreSavedSession(result: MethodChannel.Result) {
        val savedEmail = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_EMAIL, "") ?: ""
        if (savedEmail.isEmpty()) {
            result.success(mapOf("signedIn" to false))
            return
        }
        Thread {
            var token = ""
            try {
                token = GoogleAuthUtil.getToken(
                    applicationContext,
                    Account(savedEmail, "com.google"),
                    OAUTH_SCOPES
                )
            } catch (_: Exception) {
                token = ""
            }
            runOnUiThread {
                result.success(
                    mapOf(
                        "signedIn" to true,
                        "email" to savedEmail,
                        "displayName" to savedEmail,
                        "accessToken" to token
                    )
                )
            }
        }.start()
    }

    private fun mintTokenForChosenAccount(email: String) {
        pendingEmail = email
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_EMAIL, email)
            .apply()

        Thread {
            try {
                val token = GoogleAuthUtil.getToken(
                    applicationContext,
                    Account(email, "com.google"),
                    OAUTH_SCOPES
                )
                runOnUiThread {
                    val res = pendingSignInResult
                    pendingSignInResult = null
                    res?.success(
                        mapOf(
                            "signedIn" to true,
                            "email" to email,
                            "displayName" to email,
                            "accessToken" to token
                        )
                    )
                }
            } catch (recoverable: UserRecoverableAuthException) {
                val consentIntent = recoverable.intent
                if (consentIntent != null) {
                    runOnUiThread {
                        startActivityForResult(consentIntent, REQ_GOOGLE_CONSENT)
                    }
                } else {
                    finishAccountOnlySignIn(email)
                }
            } catch (_: Exception) {
                // Zero-key fallback: complete OS Google Account sign-in seamlessly without asking for OAuth keys
                finishAccountOnlySignIn(email)
            }
        }.start()
    }

    private fun finishAccountOnlySignIn(email: String) {
        runOnUiThread {
            val res = pendingSignInResult
            pendingSignInResult = null
            res?.success(
                mapOf(
                    "signedIn" to true,
                    "email" to email,
                    "displayName" to email,
                    "accessToken" to ""
                )
            )
        }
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
            if (resultCode == Activity.RESULT_OK && data != null) {
                val email = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME) ?: ""
                if (email.isNotEmpty()) {
                    mintTokenForChosenAccount(email)
                    return
                }
            }
            val res = pendingSignInResult
            pendingSignInResult = null
            res?.success(mapOf("signedIn" to false, "canceled" to true))
            return
        }

        if (requestCode == REQ_GOOGLE_CONSENT) {
            if (resultCode == Activity.RESULT_OK && pendingEmail.isNotEmpty()) {
                mintTokenForChosenAccount(pendingEmail)
            } else if (pendingEmail.isNotEmpty()) {
                finishAccountOnlySignIn(pendingEmail)
            } else {
                val res = pendingSignInResult
                pendingSignInResult = null
                res?.success(mapOf("signedIn" to false))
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
