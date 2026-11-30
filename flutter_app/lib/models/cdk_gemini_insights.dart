class CausalLinkCluster {
  final String clusterTitle;
  final List<String> relatedIssueCodes;
  final String affectedPlatforms;
  final String rootCauseAnalysis;
  final String multiLocationImpact;

  const CausalLinkCluster({
    required this.clusterTitle,
    required this.relatedIssueCodes,
    required this.affectedPlatforms,
    required this.rootCauseAnalysis,
    required this.multiLocationImpact,
  });

  factory CausalLinkCluster.fromJson(Map<String, dynamic> json) {
    final rawCodes = json['relatedIssueCodes'];
    return CausalLinkCluster(
      clusterTitle: (json['clusterTitle'] ?? 'Shared Root-Cause Cluster').toString(),
      relatedIssueCodes: rawCodes is List
          ? rawCodes.map((e) => e.toString().trim()).where((e) => e.isNotEmpty).toList()
          : const <String>[],
      affectedPlatforms: (json['affectedPlatforms'] ?? 'Website & Mobile App').toString(),
      rootCauseAnalysis: (json['rootCauseAnalysis'] ?? '').toString(),
      multiLocationImpact: (json['multiLocationImpact'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'clusterTitle': clusterTitle,
        'relatedIssueCodes': relatedIssueCodes,
        'affectedPlatforms': affectedPlatforms,
        'rootCauseAnalysis': rootCauseAnalysis,
        'multiLocationImpact': multiLocationImpact,
      };
}

class CodingChangeHypothesis {
  final int priorityRank;
  final String changeTitle;
  final String speedCategory; // e.g. 'Immediate Quick Win', 'Short-Term Fix', 'Core Refactor'
  final List<String> resolvesIssueCodes;
  final String technicalHypothesis;
  final String recommendedCodeChange;

  const CodingChangeHypothesis({
    required this.priorityRank,
    required this.changeTitle,
    required this.speedCategory,
    required this.resolvesIssueCodes,
    required this.technicalHypothesis,
    required this.recommendedCodeChange,
  });

  factory CodingChangeHypothesis.fromJson(Map<String, dynamic> json) {
    final rawCodes = json['resolvesIssueCodes'];
    return CodingChangeHypothesis(
      priorityRank: (json['priorityRank'] as num?)?.toInt() ?? 1,
      changeTitle: (json['changeTitle'] ?? 'Targeted Engineering Fix').toString(),
      speedCategory: (json['speedCategory'] ?? 'Quick Win').toString(),
      resolvesIssueCodes: rawCodes is List
          ? rawCodes.map((e) => e.toString().trim()).where((e) => e.isNotEmpty).toList()
          : const <String>[],
      technicalHypothesis: (json['technicalHypothesis'] ?? '').toString(),
      recommendedCodeChange: (json['recommendedCodeChange'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'priorityRank': priorityRank,
        'changeTitle': changeTitle,
        'speedCategory': speedCategory,
        'resolvesIssueCodes': resolvesIssueCodes,
        'technicalHypothesis': technicalHypothesis,
        'recommendedCodeChange': recommendedCodeChange,
      };
}

class UiMethodologyRecommendation {
  final String principleTitle;
  final String targetWorkflow;
  final String currentPainPoint;
  final String recommendedMethodology;

  const UiMethodologyRecommendation({
    required this.principleTitle,
    required this.targetWorkflow,
    required this.currentPainPoint,
    required this.recommendedMethodology,
  });

  factory UiMethodologyRecommendation.fromJson(Map<String, dynamic> json) {
    return UiMethodologyRecommendation(
      principleTitle: (json['principleTitle'] ?? 'Core CRM UI Methodology').toString(),
      targetWorkflow: (json['targetWorkflow'] ?? 'Multi-Dealership CRM Operations').toString(),
      currentPainPoint: (json['currentPainPoint'] ?? '').toString(),
      recommendedMethodology: (json['recommendedMethodology'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'principleTitle': principleTitle,
        'targetWorkflow': targetWorkflow,
        'currentPainPoint': currentPainPoint,
        'recommendedMethodology': recommendedMethodology,
      };
}

class CdkGeminiInsightsReport {
  final String generatedAt;
  final int analyzedIssueCount;
  final String platformScope;
  final String executiveSummary;
  final String prestonOperationalImpact;
  final List<CausalLinkCluster> causalLinks;
  final List<CodingChangeHypothesis> quickestCodingChanges;
  final List<UiMethodologyRecommendation> coreUiMethodology;

  const CdkGeminiInsightsReport({
    required this.generatedAt,
    required this.analyzedIssueCount,
    required this.platformScope,
    required this.executiveSummary,
    required this.prestonOperationalImpact,
    required this.causalLinks,
    required this.quickestCodingChanges,
    required this.coreUiMethodology,
  });

  factory CdkGeminiInsightsReport.fromJson(Map<String, dynamic> json) {
    final rawCausal = json['causalLinks'];
    final rawFixes = json['quickestCodingChanges'];
    final rawUi = json['coreUiMethodology'];
    return CdkGeminiInsightsReport(
      generatedAt: (json['generatedAt'] ?? DateTime.now().toUtc().toIso8601String()).toString(),
      analyzedIssueCount: (json['analyzedIssueCount'] as num?)?.toInt() ?? 0,
      platformScope: (json['platformScope'] ?? 'All Platforms').toString(),
      executiveSummary: (json['executiveSummary'] ?? '').toString(),
      prestonOperationalImpact: (json['prestonOperationalImpact'] ?? '').toString(),
      causalLinks: rawCausal is List
          ? rawCausal
              .whereType<Map>()
              .map((m) => CausalLinkCluster.fromJson(Map<String, dynamic>.from(m)))
              .toList()
          : const <CausalLinkCluster>[],
      quickestCodingChanges: rawFixes is List
          ? rawFixes
              .whereType<Map>()
              .map((m) => CodingChangeHypothesis.fromJson(Map<String, dynamic>.from(m)))
              .toList()
          : const <CodingChangeHypothesis>[],
      coreUiMethodology: rawUi is List
          ? rawUi
              .whereType<Map>()
              .map((m) => UiMethodologyRecommendation.fromJson(Map<String, dynamic>.from(m)))
              .toList()
          : const <UiMethodologyRecommendation>[],
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'generatedAt': generatedAt,
        'analyzedIssueCount': analyzedIssueCount,
        'platformScope': platformScope,
        'executiveSummary': executiveSummary,
        'prestonOperationalImpact': prestonOperationalImpact,
        'causalLinks': causalLinks.map((c) => c.toJson()).toList(),
        'quickestCodingChanges': quickestCodingChanges.map((c) => c.toJson()).toList(),
        'coreUiMethodology': coreUiMethodology.map((u) => u.toJson()).toList(),
      };

  String toMarkdownBrief() {
    final buf = StringBuffer();
    buf.writeln('# CDK CRM Diagnostic & Engineering Brief — Preston Automotive Group');
    buf.writeln('Generated: $generatedAt | Issues Analyzed: $analyzedIssueCount ($platformScope)');
    buf.writeln();
    buf.writeln('## 1. Executive Summary & Multi-Location CRM Impact');
    buf.writeln(executiveSummary);
    if (prestonOperationalImpact.isNotEmpty) {
      buf.writeln();
      buf.writeln('**Preston Automotive Group Dealership Impact:** $prestonOperationalImpact');
    }
    buf.writeln();
    buf.writeln('## 2. Causal Links & Shared Root-Cause Clusters');
    for (final c in causalLinks) {
      buf.writeln('### ${c.clusterTitle} (${c.affectedPlatforms})');
      if (c.relatedIssueCodes.isNotEmpty) {
        buf.writeln('- **Linked Tickets:** ${c.relatedIssueCodes.join(', ')}');
      }
      buf.writeln('- **Root-Cause Analysis:** ${c.rootCauseAnalysis}');
      if (c.multiLocationImpact.isNotEmpty) {
        buf.writeln('- **Multi-Location Impact:** ${c.multiLocationImpact}');
      }
      buf.writeln();
    }
    buf.writeln('## 3. Fastest High-Impact Coding Changes');
    for (final f in quickestCodingChanges) {
      buf.writeln('### #${f.priorityRank}: ${f.changeTitle} [${f.speedCategory}]');
      if (f.resolvesIssueCodes.isNotEmpty) {
        buf.writeln('- **Resolves:** ${f.resolvesIssueCodes.join(', ')}');
      }
      buf.writeln('- **Technical Hypothesis:** ${f.technicalHypothesis}');
      buf.writeln('- **Recommended Code Change:** ${f.recommendedCodeChange}');
      buf.writeln();
    }
    buf.writeln('## 4. Core Application UI Methodology for CDK CRM');
    for (final u in coreUiMethodology) {
      buf.writeln('### ${u.principleTitle} — *${u.targetWorkflow}*');
      buf.writeln('- **Current Pain Point:** ${u.currentPainPoint}');
      buf.writeln('- **Recommended UI Methodology:** ${u.recommendedMethodology}');
      buf.writeln();
    }
    return buf.toString().trim();
  }
}
