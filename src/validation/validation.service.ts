import { Injectable } from '@nestjs/common';
import {
  cleanText,
  parseCausesStructured,
  parseDiagnosticSteps,
  parseLifestyleSection,
  parseResearchSections,
  parseFaqs,
  parseFactsMyths,
  parseSpecialists,
  parseSources,
  parseRichTextRuns,
  parseContentNodes,
  parseStructuredSections,
  getSectionText,
  auditDiseaseParse,
  ParsedDisease,
  ParseCompletenessReport,
} from '../parsing/text-parser.util';
import {
  isRbmCell,
  parseRbm,
  blocksToPlainText,
  spansToPlainText,
  extractSpecialistsFromBlocks,
  extractFaqsFromBlocks,
  extractFactsMythsFromBlocks,
  extractSourcesFromBlocks,
  extractResearchFromBlocks,
} from '../rbm';
import { createDiseaseNumberAllocator } from '../google-sheets/disease-number.util';

const OVERVIEW_SECTION_FIELDS: Array<[RegExp, string]> = [
  [/^(?:overview|description|summary|what\s+is\s+.+)$/i, 'overview'],
  [/^(?:causes?(?:\s+and\s+risk\s+factors?)?|risk\s+factors?)$/i, 'causes'],
  [/^(?:types?(?:\s+and\s+symptoms?)?|symptoms?|clinical\s+presentation)$/i, 'typesAndSymptoms'],
  [/^(?:diagnosis|diagnostic\s+methods?)$/i, 'diagnosis'],
  [/^(?:treatments?(?:\s+and\s+management)?|management)$/i, 'treatmentsAndPharma'],
  [/^(?:research(?:\s+and\s+(?:clinical\s+)?trials?)?|clinical\s+trials?)$/i, 'treatmentsAndPharma'],
  [/^(?:lifestyle(?:\s+and\s+daily\s+support)?|daily\s+support|living\s+with\b.*|community(?:\s+and\s+support)?|support\s+and\s+resources?)$/i, 'lifestyleAndDailySupport'],
  [/^(?:faqs?|frequently\s+asked\s+questions)$/i, 'faqs'],
  [/^(?:facts?\s+(?:vs\.?|and)\s+myths?|myths?\s+and\s+facts?)$/i, 'factsMyths'],
  [/^(?:specialists?|specialist\s+directory)$/i, 'specialists'],
  [/^(?:sources?|references?)$/i, 'sources'],
];

function normalizeOverviewSectionBody(value: string): string {
  return value
    .replace(/\s+\*\*([^*]{1,80}:)\*\*\s*/g, '\n$1\n')
    .replace(/\s+(?=[•●▪▸►]\s*)/g, '\n')
    .trim();
}

function splitNumberedOverview(data: any): any {
  if (!data || typeof data.overview !== 'string' || isRbmCell(data.overview)) return data;

  const source = data.overview;
  const headingPattern = /(?:^|\s)(?:\*\*|__)\s*(\d{1,2})[.)]\s*([^*_]{2,80}?)\s*(?:\*\*|__)(?=\s|$)/g;
  const headings: Array<{ start: number; end: number; field?: string; title: string }> = [];
  let match: RegExpExecArray | null;

  while ((match = headingPattern.exec(source)) !== null) {
    const title = match[2].trim().replace(/[:.]+$/, '').trim();
    const normalizedTitle = title.replace(/&/g, 'and').replace(/\s+/g, ' ').trim();
    const field = OVERVIEW_SECTION_FIELDS.find(([pattern]) => pattern.test(normalizedTitle))?.[1];
    headings.push({
      start: match.index,
      end: headingPattern.lastIndex,
      field,
      title,
    });
  }

  if (!headings.length) return data;

  const extracted = new Map<string, string[]>();
  const unrecognized: string[] = [];
  const firstHeading = headings[0];
  let overviewIntro = source.slice(0, firstHeading.start).trim();
  if (overviewIntro.toLowerCase() === String(data.category || '').trim().toLowerCase()) {
    overviewIntro = '';
  }

  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index];
    const nextHeading = headings[index + 1];
    const body = normalizeOverviewSectionBody(
      source.slice(heading.end, nextHeading?.start ?? source.length),
    );
    if (!body) continue;
    if (!heading.field) {
      unrecognized.push(`${heading.title}\n${body}`);
    } else {
      const sectionContent = heading.field === 'treatmentsAndPharma'
        ? `${heading.title}:\n${body}`
        : body;
      extracted.set(heading.field, [...(extracted.get(heading.field) || []), sectionContent]);
    }
  }

  const result = { ...data };
  result.overview = '';
  if (overviewIntro) {
    extracted.set('overview', [overviewIntro, ...(extracted.get('overview') || [])]);
  }

  for (const [field, chunks] of extracted) {
    const existing = result[field];
    const hasExistingContent = Array.isArray(existing)
      ? existing.length > 0
      : existing !== undefined && existing !== null && String(existing).trim().length > 0;
    if (!hasExistingContent) result[field] = chunks.join('\n\n');
  }

  if (unrecognized.length) {
    const existingUncategorized = Array.isArray(result.uncategorized)
      ? result.uncategorized
      : result.uncategorized
        ? [result.uncategorized]
        : [];
    result.uncategorized = [
      ...existingUncategorized,
      ...unrecognized,
    ];
  }
  return result;
}

@Injectable()
export class ValidationService {
  validateDiseaseData(data: any): { valid: boolean; errors: string[]; sanitized: any } {
    const errors: string[] = [];
    const sanitized: any = {};
    data = splitNumberedOverview(data);

    const rawName = data?.name ? cleanText(data.name) : '';
    if (!rawName || /^disease\s*#?\s*\d+$/i.test(rawName)) {
      return { valid: false, errors: ['Missing real disease name in source row'], sanitized: null };
    }

    sanitized.diseaseNumber = data.diseaseNumber
      ? String(data.diseaseNumber).trim()
      : (data.id && String(data.id).trim() !== '' ? String(data.id).trim() : '');
    sanitized.name = rawName;
    sanitized.category = data.category ? cleanText(data.category) : 'General Rare Disease';

    // Future template fields support: commonNames, alternativeNames, synonyms
    if (data.commonNames || data.alternativeNames || data.aliases) {
      const rawCn = data.commonNames || data.alternativeNames || data.aliases;
      sanitized.commonNames = Array.isArray(rawCn)
        ? rawCn.map(String).map((s: string) => s.trim()).filter(Boolean)
        : String(rawCn).split(/[,;\n•|]+/).map((s: string) => s.trim()).filter(Boolean);
    }
    if (data.synonyms || data.medicalSynonyms) {
      const rawSyn = data.synonyms || data.medicalSynonyms;
      sanitized.synonyms = Array.isArray(rawSyn)
        ? rawSyn.map(String).map((s: string) => s.trim()).filter(Boolean)
        : String(rawSyn).split(/[,;\n•|]+/).map((s: string) => s.trim()).filter(Boolean);
    }

    // RBM container
    sanitized.rbmBlocks = {};
    let hasRbm = false;

    // 1. Overview
    if (isRbmCell(data.overview)) {
      hasRbm = true;
      const blocks = parseRbm(data.overview);
      sanitized.rbmBlocks.overview = blocks;
      sanitized.overview = blocksToPlainText(blocks);
    } else if (typeof data.overview === 'object' && data.overview !== null) {
      sanitized.overview = data.overview.simple
        ? cleanText(data.overview.simple) + (data.overview.medical ? `\n\nClinical Detail: ${cleanText(data.overview.medical)}` : '')
        : (data.overview.medical ? cleanText(data.overview.medical) : JSON.stringify(data.overview));
    } else {
      sanitized.overview = data.overview ? cleanText(data.overview) : 'Information currently being updated for this condition.';
    }

    // 2. Causes
    if (isRbmCell(data.causes)) {
      hasRbm = true;
      const blocks = parseRbm(data.causes);
      sanitized.rbmBlocks.causes = blocks;
      sanitized.causes = blocksToPlainText(blocks);
      sanitized.causesStructured = blocks
        .filter(b => b.type === 'labeled')
        .map((b: any) => ({
          title: b.label,
          explanation: spansToPlainText(b.body),
        }));
      sanitized.causesNodes = parseContentNodes(sanitized.causes);
    } else if (typeof data.causes === 'object' && data.causes !== null) {
      if (Array.isArray(data.causesStructured) && data.causesStructured.length > 0) {
        sanitized.causesStructured = data.causesStructured;
        sanitized.causes = data.causesStructured.map((c: any) => `${c.title}: ${c.explanation}`).join('\n\n');
      } else {
        const parts: string[] = [];
        const structured: any[] = [];
        if (data.causes.genetic) {
          parts.push(`Genetic Causes: ${cleanText(data.causes.genetic)}`);
          structured.push({ title: 'Genetic Causes', explanation: cleanText(data.causes.genetic) });
        }
        if (data.causes.environmental) {
          parts.push(`Environmental Factors: ${cleanText(data.causes.environmental)}`);
          structured.push({ title: 'Environmental Factors', explanation: cleanText(data.causes.environmental) });
        }
        if (data.causes.unknown) {
          parts.push(`Other / Idiopathic Factors: ${cleanText(data.causes.unknown)}`);
          structured.push({ title: 'Other / Idiopathic Factors', explanation: cleanText(data.causes.unknown) });
        }
        sanitized.causes = parts.join('\n\n') || 'Information not available';
        sanitized.causesStructured = structured.length ? structured : parseCausesStructured(sanitized.causes);
      }
      sanitized.causesNodes = parseContentNodes(sanitized.causes);
    } else {
      sanitized.causes = data.causes ? cleanText(data.causes) : 'Information not available';
      sanitized.causesStructured = Array.isArray(data.causesStructured) && data.causesStructured.length > 0
        ? data.causesStructured
        : parseCausesStructured(data.causes || '');
      sanitized.causesNodes = parseContentNodes(data.causes || '');
    }

    // 3. Types and Symptoms
    const typesAndSymptomsRaw = typeof data.typesAndSymptoms === 'string' ? data.typesAndSymptoms.trim() : '';
    let typeSections: any[] = [];
    let symptomSections: any[] = [];
    if (isRbmCell(typesAndSymptomsRaw)) {
      hasRbm = true;
      const blocks = parseRbm(typesAndSymptomsRaw);
      sanitized.rbmBlocks.typesSymptoms = blocks;
      sanitized.typesAndSymptomsRaw = blocksToPlainText(blocks);
      sanitized.typesAndSymptomsSections = parseStructuredSections(sanitized.typesAndSymptomsRaw);
      sanitized.typesStructured = [];
      sanitized.symptomsStructured = [];
      for (const b of blocks) {
        if (b.type === 'labeled') {
          sanitized.typesStructured.push({
            title: b.label,
            description: spansToPlainText(b.body),
          });
        } else if (b.type === 'list') {
          for (const item of b.items) {
            sanitized.symptomsStructured.push({
              name: spansToPlainText(item.spans),
            });
          }
        }
      }
      sanitized.typesAndSymptoms = sanitized.symptomsStructured.map((s: any) => s.name);
      sanitized.typesNodes = sanitized.typesAndSymptomsSections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
      sanitized.symptomsNodes = [];
    } else {
      sanitized.typesAndSymptomsRaw = typesAndSymptomsRaw;
      sanitized.typesAndSymptomsSections = parseStructuredSections(typesAndSymptomsRaw);
      typeSections = sanitized.typesAndSymptomsSections.filter((section: any) =>
        /types?|subtypes?|forms?|variants?|classes/i.test(section.title),
      );
      symptomSections = sanitized.typesAndSymptomsSections.filter((section: any) =>
        /symptom/i.test(section.title),
      );
      sanitized.typesAndSymptoms = symptomSections.flatMap((section: any) =>
        section.content
          .filter((node: any) => node.type === 'bullet' || node.type === 'numbered' || node.type === 'subsection')
          .map((node: any) => node.title?.map((run: any) => run.text).join('') || node.content?.map((run: any) => run.text).join('') || '')
          .filter(Boolean),
      );
      sanitized.typesStructured = typeSections.map((section: any) => ({
        title: section.title,
        description: '',
        characteristics: section.content.map((node: any) => getSectionText({ title: '', raw: '', content: [node] })).filter(Boolean),
      }));
      sanitized.symptomsStructured = symptomSections.flatMap((section: any) =>
        section.content.map((node: any) => {
          if (!['bullet', 'numbered', 'subsection'].includes(node.type)) return null;
          const name = node.title?.map((run: any) => run.text).join('').trim() ||
            node.content?.map((run: any) => run.text).join('').trim() || '';
          const description = node.children?.map((child: any) => child.content?.map((run: any) => run.text).join('') || '').filter(Boolean).join('\n') || '';
          return name ? { name, description } : null;
        }).filter(Boolean),
      );
      sanitized.typesNodes = sanitized.typesAndSymptomsSections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
      sanitized.symptomsNodes = symptomSections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
    }

    // 4. Diagnosis
    const diagnosisRaw = typeof data.diagnosis === 'string' ? data.diagnosis.trim() : '';
    if (isRbmCell(diagnosisRaw)) {
      hasRbm = true;
      const blocks = parseRbm(diagnosisRaw);
      sanitized.rbmBlocks.diagnosis = blocks;
      sanitized.diagnosisRaw = blocksToPlainText(blocks);
      sanitized.diagnosis = blocks
        .filter(b => b.type === 'group')
        .map((g: any, idx: number) => {
          const whatB = g.blocks?.find((b: any) => b.type === 'labeled' && /what/i.test(b.label));
          const howB = g.blocks?.find((b: any) => b.type === 'labeled' && /how/i.test(b.label));
          const resB = g.blocks?.find((b: any) => b.type === 'labeled' && /result/i.test(b.label));
          return {
            name: g.title || `Diagnostic Method ${idx + 1}`,
            what: whatB ? spansToPlainText(whatB.body) : '',
            how: howB ? spansToPlainText(howB.body) : '',
            result: resB ? spansToPlainText(resB.body) : '',
          };
        });
      sanitized.diagnosisSections = parseStructuredSections(sanitized.diagnosisRaw);
      sanitized.diagnosisNodes = sanitized.diagnosisSections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
    } else {
      sanitized.diagnosisRaw = diagnosisRaw;
      sanitized.diagnosis = parseDiagnosticSteps(data.diagnosis || '');
      sanitized.diagnosisSections = parseStructuredSections(sanitized.diagnosisRaw);
      sanitized.diagnosisNodes = sanitized.diagnosisSections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
    }

    // 5. Lifestyle & Daily Support
    const lifestyleRaw = typeof data.lifestyleAndDailySupport === 'string' ? data.lifestyleAndDailySupport.trim() : '';
    if (isRbmCell(lifestyleRaw)) {
      hasRbm = true;
      const blocks = parseRbm(lifestyleRaw);
      sanitized.rbmBlocks.lifestyle = blocks;
      sanitized.lifestyleAndDailySupportRaw = blocksToPlainText(blocks);
      sanitized.lifestyleAndDailySupport = parseLifestyleSection(sanitized.lifestyleAndDailySupportRaw);
      sanitized.lifestyleNodes = sanitized.lifestyleAndDailySupport.sections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
    } else {
      sanitized.lifestyleAndDailySupportRaw = lifestyleRaw;
      sanitized.lifestyleAndDailySupport = parseLifestyleSection(data.lifestyleAndDailySupport || '');
      sanitized.lifestyleNodes = sanitized.lifestyleAndDailySupport.sections.map((section: any) => ({
        type: 'section',
        title: parseRichTextRuns(section.title),
        children: section.content,
      }));
    }

    // 6. Treatments & Research Directory
    const treatmentsRaw = typeof data.treatmentsAndPharma === 'string' ? data.treatmentsAndPharma.trim() : '';
    if (isRbmCell(treatmentsRaw)) {
      hasRbm = true;
      const blocks = parseRbm(treatmentsRaw);
      sanitized.rbmBlocks.research = blocks;
      sanitized.treatmentsAndPharmaRaw = blocksToPlainText(blocks);
      const ext = extractResearchFromBlocks(blocks);
      sanitized.researchSections = parseResearchSections(sanitized.treatmentsAndPharmaRaw);
      sanitized.treatmentSections = ext.treatmentSections;
      sanitized.clinicalTrials = ext.clinicalTrials;
      sanitized.researchOrganizations = ext.researchOrganizations;
      sanitized.treatmentsAndPharma = [
        ...sanitized.clinicalTrials,
        ...sanitized.researchOrganizations,
      ];
    } else {
      sanitized.treatmentsAndPharmaRaw = treatmentsRaw;
      sanitized.researchSections = parseResearchSections(sanitized.treatmentsAndPharmaRaw);
      sanitized.treatmentSections = sanitized.researchSections.filter((section: any) => section.kind === 'treatment');
      sanitized.clinicalTrials = sanitized.researchSections
        .filter((section: any) => section.kind === 'clinicalTrials')
        .flatMap((section: any) => section.organizations);
      sanitized.researchOrganizations = sanitized.researchSections
        .filter((section: any) => section.kind === 'research')
        .flatMap((section: any) => section.organizations);
      sanitized.treatmentsAndPharma = [
        ...sanitized.clinicalTrials,
        ...sanitized.researchOrganizations,
      ];
    }

    // ── Nested data fields ───────────────────────────────────────────────────

    sanitized.faqsRaw = typeof data.faqs === 'string' ? cleanText(data.faqs) : '';
    if (isRbmCell(data.faqs)) {
      hasRbm = true;
      const blocks = parseRbm(data.faqs);
      sanitized.rbmBlocks.faqs = blocks;
      sanitized.faqsRaw = blocksToPlainText(blocks);
      sanitized.faqs = extractFaqsFromBlocks(blocks);
    } else if (data.faqs && Array.isArray(data.faqs)) {
      sanitized.faqs = data.faqs
        .map((faq: any) => this.validateFaq(faq))
        .filter((f: any) => f.valid)
        .map((f: any) => f.data);
    } else if (data.faqs && typeof data.faqs === 'string') {
      sanitized.faqs = parseFaqs(data.faqs);
    } else {
      sanitized.faqs = [];
    }

    sanitized.factsMythsRaw = typeof data.factsMyths === 'string' ? data.factsMyths.trim() : '';
    if (isRbmCell(data.factsMyths)) {
      hasRbm = true;
      const blocks = parseRbm(data.factsMyths);
      sanitized.rbmBlocks.myths = blocks;
      sanitized.factsMythsRaw = blocksToPlainText(blocks);
      sanitized.factsMyths = extractFactsMythsFromBlocks(blocks);
    } else if (data.factsMyths && Array.isArray(data.factsMyths)) {
      sanitized.factsMyths = data.factsMyths
        .map((fm: any) => this.validateFactMyth(fm))
        .filter((f: any) => f.valid)
        .map((f: any) => f.data);
    } else if (data.factsMyths && typeof data.factsMyths === 'string') {
      sanitized.factsMyths = parseFactsMyths(data.factsMyths);
    } else {
      sanitized.factsMyths = [];
    }

    sanitized.specialistsRaw = typeof data.specialists === 'string' ? data.specialists.trim() : '';
    if (isRbmCell(data.specialists)) {
      hasRbm = true;
      const blocks = parseRbm(data.specialists);
      sanitized.rbmBlocks.specialists = blocks;
      sanitized.specialistsRaw = blocksToPlainText(blocks);
      sanitized.specialists = extractSpecialistsFromBlocks(blocks);
    } else if (data.specialists && Array.isArray(data.specialists)) {
      sanitized.specialists = data.specialists
        .map((spec: any) => this.validateSpecialist(spec))
        .filter((s: any) => s.valid)
        .map((s: any) => s.data);
    } else if (data.specialists && typeof data.specialists === 'string') {
      sanitized.specialists = parseSpecialists(data.specialists);
    } else {
      sanitized.specialists = [];
    }

    sanitized.sourcesRaw = typeof data.sources === 'string' ? cleanText(data.sources) : '';
    if (isRbmCell(data.sources)) {
      hasRbm = true;
      const blocks = parseRbm(data.sources);
      sanitized.rbmBlocks.sources = blocks;
      sanitized.sourcesRaw = blocksToPlainText(blocks);
      sanitized.sources = extractSourcesFromBlocks(blocks);
    } else if (data.sources && Array.isArray(data.sources)) {
      sanitized.sources = data.sources
        .map((source: any) => this.validateSource(source))
        .filter((s: any) => s.valid)
        .map((s: any) => s.data);
    } else if (data.sources && typeof data.sources === 'string') {
      sanitized.sources = parseSources(data.sources);
    } else {
      sanitized.sources = [];
    }

    // Metadata
    sanitized.docUrl = data.docUrl || data.doc_url || '';
    sanitized.docId = data.docId || data.doc_id || '';
    sanitized.lastSynced = data.lastSynced || data.last_synced || '';
    sanitized.formatVersion = data.formatVersion || data.format_version || (hasRbm ? 'rbm:1' : 'legacy');
    sanitized.validationStatus = data.validationStatus || data.validation_status || 'VALID';
    sanitized.sourceHash = data.sourceHash || data.source_hash || '';
    sanitized.approved = data.approved !== undefined ? data.approved : true;
    if (!hasRbm) {
      delete sanitized.rbmBlocks;
    }

    // REQUIREMENT 14: Specialist sources MUST also be in global disease sources list (deduplicated)
    const specialistUrls = new Set<string>();
    sanitized.specialists.forEach((spec: any) => {
      if (Array.isArray(spec.sources)) {
        spec.sources.forEach((srcUrl: string) => {
          if (srcUrl && typeof srcUrl === 'string') specialistUrls.add(srcUrl.trim());
        });
      }
    });

    specialistUrls.forEach((specUrl) => {
      const exists = sanitized.sources.some((s: any) => s.url === specUrl);
      if (!exists) {
        sanitized.sources.push({
          title: `Specialist Reference Link`,
          url: specUrl,
          type: 'Specialist Source',
          description: 'Provided in specialist profile reference sources',
        });
      }
    });

    // Fallback unclassified content container
    sanitized.uncategorizedContent = [];
    if (data.uncategorized && Array.isArray(data.uncategorized)) {
      sanitized.uncategorizedContent = data.uncategorized.map((s: any) => cleanText(String(s)));
    } else if (data.uncategorized && typeof data.uncategorized === 'string') {
      sanitized.uncategorizedContent = [cleanText(data.uncategorized)];
    }

    // Full Lossless ParsedDisease Model & Audit
    const fullParsedModel: ParsedDisease = {
      metadata: {
        diseaseNumber: sanitized.diseaseNumber,
        name: sanitized.name,
        category: sanitized.category,
      },
      name: parseRichTextRuns(sanitized.name),
      category: parseRichTextRuns(sanitized.category),
      overview: parseRichTextRuns(sanitized.overview),
      causes: sanitized.causesNodes,
      types: sanitized.typesNodes,
      symptoms: sanitized.symptomsNodes,
      typesAndSymptomsSections: sanitized.typesAndSymptomsSections,
      diagnosis: sanitized.diagnosisNodes,
      diagnosisSections: sanitized.diagnosisSections,
      lifestyle: {
        dailySupport: sanitized.lifestyleNodes,
        therapies: sanitized.lifestyleAndDailySupport.sections
          .filter((section: any) => /therap/i.test(section.title))
          .flatMap((section: any) => section.content),
        nutrition: sanitized.lifestyleAndDailySupport.sections
          .filter((section: any) => /nutrition|diet|eating/i.test(section.title))
          .flatMap((section: any) => section.content),
        devices: sanitized.lifestyleAndDailySupport.sections
          .filter((section: any) => /device|equipment|assistive/i.test(section.title))
          .flatMap((section: any) => section.content),
        caregiverSupport: sanitized.lifestyleAndDailySupport.sections
          .filter((section: any) => /caregiver|daily care|tips|advice/i.test(section.title))
          .flatMap((section: any) => section.content),
        community: sanitized.lifestyleAndDailySupport.sections
          .filter((section: any) => /community|support (?:groups?|networks?|resources?)|regional.*groups?/i.test(section.title))
          .flatMap((section: any) => section.content),
        sections: sanitized.lifestyleAndDailySupport.sections,
        communities: sanitized.lifestyleAndDailySupport.communities,
      },
      research: sanitized.treatmentsAndPharma,
      researchSections: sanitized.researchSections,
      faqs: sanitized.faqs,
      factsMyths: sanitized.factsMyths,
      specialists: sanitized.specialists,
      sources: sanitized.sources,
      disclaimer: parseRichTextRuns('This is for general educational purposes only and is not a substitute for professional medical advice, diagnosis, or treatment. Always consult a qualified physician regarding any medical condition.'),
      unclassified: sanitized.uncategorizedContent.map((c: string) => ({ type: 'unclassified', content: parseRichTextRuns(c) })),
      audit: {
        sourceCharacters: 0,
        parsedCharacters: 0,
        sourceUrls: 0,
        parsedUrls: 0,
        sourceSections: 14,
        parsedSections: 14,
        missingContent: [],
        warnings: [],
        complete: true,
      },
    };

    fullParsedModel.audit = auditDiseaseParse(data, fullParsedModel);
    sanitized.parsedDiseaseModel = fullParsedModel;

    // Parse Completeness Report
    const report: ParseCompletenessReport = {
      sourceSectionsCount: fullParsedModel.audit.sourceSections,
      parsedSectionsCount: fullParsedModel.audit.parsedSections,
      displayedSectionsCount: fullParsedModel.audit.parsedSections,
      causesCount: sanitized.causesStructured.length || (sanitized.causes ? 1 : 0),
      typesCount: typeSections.length,
      symptomsCount: symptomSections.length,
      diagnosisCount: sanitized.diagnosisSections.length,
      faqsCount: sanitized.faqs.length || 0,
      mythsCount: sanitized.factsMyths.length || 0,
      specialistsCount: sanitized.specialists.length || 0,
      sourcesCount: sanitized.sources.length || 0,
      researchCount: sanitized.treatmentsAndPharma.length || 0,
      uncategorizedItemsCount: sanitized.uncategorizedContent.length || 0,
      isComplete: fullParsedModel.audit.complete,
    };
    sanitized.parseCompletenessReport = report;

    return {
      valid: true,
      errors: [],
      sanitized,
    };
  }

  private validateFaq(faq: any): { valid: boolean; data: any } {
    if (!faq.question || typeof faq.question !== 'string') {
      return { valid: false, data: faq };
    }
    return {
      valid: true,
      data: {
        question: cleanText(faq.question),
        answer: cleanText(faq.answer || 'Consult specialist for full medical guidance.'),
        order: faq.order || 0,
        questionRuns: parseRichTextRuns(faq.question),
        answerRuns: parseRichTextRuns(faq.answer || ''),
      },
    };
  }

  private validateFactMyth(fm: any): { valid: boolean; data: any } {
    const mythText = fm.myth || fm.statement || 'Common Misconception';
    const factText = fm.fact || fm.explanation || 'Verified Medical Fact';
    return {
      valid: true,
      data: {
        myth: parseRichTextRuns(mythText),
        fact: parseRichTextRuns(factText),
        statement: mythText,
        isFact: fm.isFact ?? false,
        explanation: factText,
        order: fm.order || 0,
      },
    };
  }

  private validateSpecialist(spec: any): { valid: boolean; data: any } {
    if (!spec.name || typeof spec.name !== 'string' || spec.name.trim() === '') {
      return { valid: false, data: spec };
    }

    return {
      valid: true,
      data: {
        name: cleanText(spec.name),
        profession: spec.profession ? cleanText(spec.profession) : '',
        specialization: spec.specialization ? cleanText(spec.specialization) : '',
        organization: spec.organization ? cleanText(spec.organization) : '',
        location: spec.location ? cleanText(spec.location) : '',
        contact: spec.contact ? cleanText(spec.contact) : null,
        publications: spec.publications ? cleanText(spec.publications) : '',
        sources: Array.isArray(spec.sources)
          ? spec.sources.map((s: any) => cleanText(String(s)))
          : (spec.sources ? [cleanText(String(spec.sources))] : []),
        links: Array.isArray(spec.links) ? spec.links : [],
        additionalContent: Array.isArray(spec.additionalContent) ? spec.additionalContent : [],
        focus: spec.focus || spec.specialization || spec.profession || '',
        why: spec.why || '',
      },
    };
  }

  private validateSource(source: any): { valid: boolean; data: any } {
    if (!source.title && !source.url) {
      return { valid: false, data: source };
    }
    return {
      valid: true,
      data: {
        title: cleanText(source.title || source.url || 'Reference Source'),
        url: source.url ? cleanText(source.url) : null,
        type: cleanText(source.type || 'Reference'),
        description: source.description ? cleanText(source.description) : '',
      },
    };
  }

  transformGoogleSheetsData(rawData: any[]): any[] {
    console.log(`Transforming ${rawData?.length || 0} raw rows from Google Sheets...`);
    if (!Array.isArray(rawData)) return [];

    const validRows = rawData.filter(row => {
      if (!row || typeof row !== 'object') return false;
      const name = String(row.name || '').trim();
      // Row MUST have a real, valid disease name (not empty, not dummy placeholder)
      if (!name || /^disease\s*#?\s*\d+$/i.test(name)) return false;
      return true;
    });

    const diseaseNumberAllocator = createDiseaseNumberAllocator(
      validRows.map(row => row.diseaseNumber),
    );

    return validRows.map(row => {
      const transformed: any = { ...row };
      const existingNumber =
        transformed.diseaseNumber !== undefined && transformed.diseaseNumber !== null
          ? String(transformed.diseaseNumber).trim()
          : '';

      transformed.diseaseNumber = existingNumber || diseaseNumberAllocator.next();

        transformed.name = String(transformed.name).trim();

        const stringFields = [
          'name', 'category', 'overview', 'causes',
          'typesAndSymptoms', 'diagnosis', 'lifestyleAndDailySupport', 'treatmentsAndPharma',
        ];

        for (const field of stringFields) {
          if (transformed[field] !== undefined && transformed[field] !== null) {
            if (typeof transformed[field] === 'string') {
              transformed[field] = transformed[field].trim();
            }
          }
        }

        ['faqs', 'factsMyths', 'specialists', 'sources'].forEach(field => {
          if (transformed[field] && typeof transformed[field] === 'string') {
            const raw = transformed[field].trim();
            if (raw === '') {
              transformed[field] = [];
              return;
            }
            try {
              transformed[field] = JSON.parse(raw);
            } catch {
              // Non-JSON strings parsed via validation service
            }
          }
        });

        return transformed;
      });
  }
}
