class IssueAttachment {
  final String id;
  final String name;
  final String mimeType;
  final int size;
  final String driveFileId;
  final String webViewLink;
  final String uploadedAt;

  const IssueAttachment({
    required this.id,
    required this.name,
    required this.mimeType,
    required this.size,
    required this.driveFileId,
    required this.webViewLink,
    required this.uploadedAt,
  });

  bool get isImage {
    final lowerMime = mimeType.toLowerCase();
    if (lowerMime.startsWith('image/')) return true;
    final lowerName = name.toLowerCase();
    return lowerName.endsWith('.png') ||
        lowerName.endsWith('.jpg') ||
        lowerName.endsWith('.jpeg') ||
        lowerName.endsWith('.webp') ||
        lowerName.endsWith('.gif');
  }

  factory IssueAttachment.fromJson(Map<String, dynamic> json) {
    final fid = (json['driveFileId'] ?? '').toString();
    final link = (json['webViewLink'] ?? '').toString();
    return IssueAttachment(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? 'attachment').toString(),
      mimeType: (json['mimeType'] ?? 'application/octet-stream').toString(),
      size: (json['size'] as num?)?.toInt() ?? 0,
      driveFileId: fid,
      webViewLink: link.isNotEmpty
          ? link
          : (fid.isNotEmpty ? 'https://drive.google.com/file/d/$fid/view' : ''),
      uploadedAt: (json['uploadedAt'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'mimeType': mimeType,
        'size': size,
        'driveFileId': driveFileId,
        'webViewLink': webViewLink,
        'uploadedAt': uploadedAt,
      };
}

class IssueNote {
  final String id;
  final String text;
  final String authorEmail;
  final String authorName;
  final String createdAt;

  const IssueNote({
    required this.id,
    required this.text,
    required this.authorEmail,
    required this.authorName,
    required this.createdAt,
  });

  factory IssueNote.fromJson(Map<String, dynamic> json) {
    final email = (json['authorEmail'] ?? '').toString();
    final name = (json['authorName'] ?? '').toString();
    return IssueNote(
      id: (json['id'] ?? '').toString(),
      text: (json['text'] ?? '').toString(),
      authorEmail: email,
      authorName: name.isNotEmpty ? name : (email.isNotEmpty ? email : 'User'),
      createdAt: (json['createdAt'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'text': text,
        'authorEmail': authorEmail,
        'authorName': authorName,
        'createdAt': createdAt,
      };
}

class CdkIssue {
  static const List<String> allStatuses = <String>[
    'Open',
    'In Progress',
    'Unresolved',
    'Resolved',
  ];

  final String id;
  final String issueCode;
  final int issueNumber;
  final String platform; // 'Website' | 'Mobile App'
  final String description;
  final String evidenceLink;
  final String status; // 'Open' | 'In Progress' | 'Unresolved' | 'Resolved'
  final List<IssueAttachment> attachments;
  final List<IssueNote> notes;
  final String createdByEmail;
  final String createdByName;
  final String createdAt;
  final String updatedAt;
  final String statusUpdatedAt;

  const CdkIssue({
    required this.id,
    required this.issueCode,
    required this.issueNumber,
    required this.platform,
    required this.description,
    required this.evidenceLink,
    required this.status,
    required this.attachments,
    required this.notes,
    required this.createdByEmail,
    required this.createdByName,
    required this.createdAt,
    required this.updatedAt,
    required this.statusUpdatedAt,
  });

  factory CdkIssue.fromJson(Map<String, dynamic> json) {
    final rawAtts = json['attachments'];
    final rawNotes = json['notes'];
    return CdkIssue(
      id: (json['id'] ?? '').toString(),
      issueCode: (json['issueCode'] ?? 'CDK-1001').toString(),
      issueNumber: (json['issueNumber'] as num?)?.toInt() ?? 1001,
      platform: (json['platform'] ?? 'Website').toString(),
      description: (json['description'] ?? '').toString(),
      evidenceLink: (json['evidenceLink'] ?? '').toString(),
      status: (json['status'] ?? 'Open').toString(),
      attachments: rawAtts is List
          ? rawAtts
              .whereType<Map>()
              .map((m) => IssueAttachment.fromJson(Map<String, dynamic>.from(m)))
              .toList()
          : const <IssueAttachment>[],
      notes: rawNotes is List
          ? rawNotes
              .whereType<Map>()
              .map((m) => IssueNote.fromJson(Map<String, dynamic>.from(m)))
              .toList()
          : const <IssueNote>[],
      createdByEmail: (json['createdByEmail'] ?? '').toString(),
      createdByName: (json['createdByName'] ?? '').toString(),
      createdAt: (json['createdAt'] ?? '').toString(),
      updatedAt: (json['updatedAt'] ?? '').toString(),
      statusUpdatedAt: (json['statusUpdatedAt'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'issueCode': issueCode,
        'issueNumber': issueNumber,
        'platform': platform,
        'description': description,
        'evidenceLink': evidenceLink,
        'status': status,
        'attachments': attachments.map((a) => a.toJson()).toList(),
        'notes': notes.map((n) => n.toJson()).toList(),
        'createdByEmail': createdByEmail,
        'createdByName': createdByName,
        'createdAt': createdAt,
        'updatedAt': updatedAt,
        'statusUpdatedAt': statusUpdatedAt,
      };

  CdkIssue copyWith({
    String? platform,
    String? description,
    String? evidenceLink,
    String? status,
    List<IssueAttachment>? attachments,
    List<IssueNote>? notes,
    String? updatedAt,
    String? statusUpdatedAt,
  }) {
    return CdkIssue(
      id: id,
      issueCode: issueCode,
      issueNumber: issueNumber,
      platform: platform ?? this.platform,
      description: description ?? this.description,
      evidenceLink: evidenceLink ?? this.evidenceLink,
      status: status ?? this.status,
      attachments: attachments ?? this.attachments,
      notes: notes ?? this.notes,
      createdByEmail: createdByEmail,
      createdByName: createdByName,
      createdAt: createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
      statusUpdatedAt: statusUpdatedAt ?? this.statusUpdatedAt,
    );
  }
}

class StagedUploadFile {
  final String name;
  final String mimeType;
  final int size;
  final String base64;

  const StagedUploadFile({
    required this.name,
    required this.mimeType,
    required this.size,
    required this.base64,
  });

  bool get isImage {
    final m = mimeType.toLowerCase();
    if (m.startsWith('image/')) return true;
    final n = name.toLowerCase();
    return n.endsWith('.png') ||
        n.endsWith('.jpg') ||
        n.endsWith('.jpeg') ||
        n.endsWith('.webp') ||
        n.endsWith('.gif');
  }

  String get formattedSize {
    if (size < 1024) return '$size B';
    if (size < 1024 * 1024) return '${(size / 1024).toStringAsFixed(1)} KB';
    return '${(size / (1024 * 1024)).toStringAsFixed(2)} MB';
  }

  Map<String, dynamic> toUploadJson() => {
        'name': name,
        'mimeType': mimeType,
        'base64': base64,
      };
}

/// Scrubs leading sequential numbering markers (e.g., "1. ", "2) ", "(3) ", "#4: ",
/// "Issue 5 - ", "• 6. ") while preserving genuine numbers inside technical descriptions.
String scrubSequentialNumberPrefix(String input) {
  var s = input.trim();
  final pattern = RegExp(
    r'^(?:[-*•]\s*)?(?:(?:issue|ticket|item|bug|problem)\s*#?\s*\d+\s*[:.)\-–—]+\s*|#\s*\d+\s*[:.)\-–—]*\s*|\(\s*\d+\s*\)\s*[:.\-–—]*\s*|\[\s*\d+\s*\]\s*[:.\-–—]*\s*|\d+\s*(?:[.):\-–—]+)\s*)',
    caseSensitive: false,
  );
  while (pattern.hasMatch(s)) {
    s = s.replaceFirst(pattern, '').trimLeft();
  }
  return s.trim();
}

class ParsedTicketDraft {
  final String description;
  final String platform; // 'Website' | 'Mobile App'
  final String evidenceLink;

  const ParsedTicketDraft({
    required this.description,
    required this.platform,
    this.evidenceLink = '',
  });

  ParsedTicketDraft copyWith({
    String? description,
    String? platform,
    String? evidenceLink,
  }) {
    return ParsedTicketDraft(
      description: description ?? this.description,
      platform: platform ?? this.platform,
      evidenceLink: evidenceLink ?? this.evidenceLink,
    );
  }
}
