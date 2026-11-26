/**
 * Intelligent Disease Search Engine for RareBridge Backend
 *
 * Implements strict 6-tier ranking architecture:
 * 1. Exact official disease-name matches
 * 2. Exact common-name and synonym matches
 * 3. Partial name and synonym matches
 * 4. Abbreviation and acronym matches
 * 5. Fuzzy spelling matches
 * 6. Related terminology and descriptive semantic matches
 */

export enum SearchRank {
  EXACT_OFFICIAL = 1,
  EXACT_COMMON_SYNONYM = 2,
  PARTIAL_NAME_SYNONYM = 3,
  ACRONYM_ABBREVIATION = 4,
  FUZZY_SPELLING = 5,
  RELATED_TERMINOLOGY = 6,
}

export function normalizeText(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[—–_/\-\.,;:!?'"`()\[\]{}*+&#@|\\<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCompact(input: string | null | undefined): string {
  if (!input) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function damerauLevenshteinDistance(a: string, b: string): number {
  const aLen = a.length;
  const bLen = b.length;
  if (aLen === 0) return bLen;
  if (bLen === 0) return aLen;
  if (a === b) return 0;

  const matrix: number[][] = Array.from({ length: aLen + 1 }, () =>
    new Array(bLen + 1).fill(0)
  );

  for (let i = 0; i <= aLen; i++) matrix[i][0] = i;
  for (let j = 0; j <= bLen; j++) matrix[0][j] = j;

  for (let i = 1; i <= aLen; i++) {
    for (let j = 1; j <= bLen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let min = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        min = Math.min(min, matrix[i - 2][j - 2] + 1);
      }
      matrix[i][j] = min;
    }
  }

  return matrix[aLen][bLen];
}

export function isFuzzyMatch(query: string, target: string): { matched: boolean; distance: number; similarity: number } {
  const q = normalizeText(query);
  const t = normalizeText(target);
  if (!q || !t) return { matched: false, distance: 999, similarity: 0 };
  if (q === t) return { matched: true, distance: 0, similarity: 1.0 };

  const allowedDistance = q.length <= 3 ? 0 : q.length <= 7 ? 1 : 2;
  if (Math.abs(q.length - t.length) > allowedDistance) {
    return { matched: false, distance: 999, similarity: 0 };
  }

  const distance = damerauLevenshteinDistance(q, t);
  const matched = distance <= allowedDistance;
  const maxLen = Math.max(q.length, t.length);
  const similarity = maxLen > 0 ? Math.max(0, 1 - distance / maxLen) : 0;

  return { matched, distance, similarity };
}

export interface CuratedEntry {
  matchKeys: string[];
  acronyms: string[];
  commonNames: string[];
  synonyms: string[];
  subtypes: string[];
  genesAndBiomarkers: string[];
  symptomsAndTraits: string[];
}

export const BACKEND_KNOWLEDGE: CuratedEntry[] = [
  {
    matchKeys: ['adrenoleukodystrophy', 'x linked adrenoleukodystrophy', 'x ald', 'ald'],
    acronyms: ['ALD', 'X-ALD', 'AMN', 'CCALD'],
    commonNames: ["Lorenzo's Oil Disease", "Schilder's Disease"],
    synonyms: ['Adrenomyeloneuropathy', 'X-linked adrenoleukodystrophy'],
    subtypes: ['Childhood Cerebral ALD', 'Adrenomyeloneuropathy (AMN)', 'Addison-only phenotype'],
    genesAndBiomarkers: ['ABCD1', 'VLCFA', 'Very long-chain fatty acids', 'Peroxisome'],
    symptomsAndTraits: ['bronze skin', 'loss of myelin', 'adrenal crisis', 'stiff legs', 'spastic gait'],
  },
  {
    matchKeys: ['epidermolysis bullosa', 'eb'],
    acronyms: ['EB', 'EBS', 'JEB', 'DEB'],
    commonNames: ['Butterfly Skin Disease', 'Cotton Wool Baby', 'Fragile Skin Condition'],
    synonyms: ['Epidermolysis bullosa simplex', 'Junctional epidermolysis bullosa', 'Dystrophic epidermolysis bullosa'],
    subtypes: ['EB Simplex', 'Junctional EB', 'Dystrophic EB', 'Kindler EB'],
    genesAndBiomarkers: ['COL7A1', 'KRT5', 'KRT14', 'Type VII collagen'],
    symptomsAndTraits: ['fragile skin', 'skin blistering', 'blistering skin', 'butterfly children', 'mitten deformities'],
  },
  {
    matchKeys: ['amyotrophic lateral sclerosis', 'als'],
    acronyms: ['ALS', 'MND'],
    commonNames: ["Lou Gehrig's Disease", 'Motor Neurone Disease'],
    synonyms: ['Motor neuron disease', 'Progressive bulbar palsy'],
    subtypes: ['Sporadic ALS', 'Familial ALS', 'Bulbar-onset ALS'],
    genesAndBiomarkers: ['SOD1', 'C9orf72', 'TARDBP', 'FUS', 'TDP-43'],
    symptomsAndTraits: ['muscle weakness', 'muscle twitching', 'slurred speech', 'trouble swallowing', 'loss of motor function'],
  },
  {
    matchKeys: ['amyloidosis'],
    acronyms: ['AL', 'ATTR', 'AA', 'ATTRv', 'ATTRwt'],
    commonNames: ['Protein Misfolding Disorder', 'Stiff Heart Disease'],
    synonyms: ['Light chain amyloidosis', 'Transthyretin amyloidosis', 'Familial amyloid polyneuropathy'],
    subtypes: ['AL Amyloidosis', 'Hereditary ATTR', 'Wild-type ATTR'],
    genesAndBiomarkers: ['TTR', 'Transthyretin', 'Free light chains'],
    symptomsAndTraits: ['misfolded proteins', 'protein buildup', 'carpal tunnel', 'stiff heart', 'raccoon eyes'],
  },
  {
    matchKeys: ['adrenocortical carcinoma', 'acc'],
    acronyms: ['ACC'],
    commonNames: ['Adrenal Gland Cancer'],
    synonyms: ['Adrenal cortical carcinoma', 'Malignant adrenocortical tumor'],
    subtypes: ['Functioning ACC', 'Non-functioning ACC'],
    genesAndBiomarkers: ['TP53', 'Cortisol', 'Aldosterone'],
    symptomsAndTraits: ['adrenal tumor', 'excess cortisol', 'cushingoid features', 'rapid weight gain', 'moon face'],
  },
  {
    matchKeys: ['alexander disease', 'axd'],
    acronyms: ['AxD'],
    commonNames: ['GFAP Astrocytopathy'],
    synonyms: ['Fibrinoid leukodystrophy'],
    subtypes: ['Type I Alexander Disease', 'Type II Alexander Disease'],
    genesAndBiomarkers: ['GFAP', 'Rosenthal fibers'],
    symptomsAndTraits: ['enlarged head', 'macrocephaly', 'seizures in infants', 'developmental regression'],
  },
  {
    matchKeys: ['batten disease', 'cln'],
    acronyms: ['CLN', 'NCL'],
    commonNames: ['Spielmeyer-Vogt Disease'],
    synonyms: ['Neuronal ceroid lipofuscinosis', 'Pediatric dementia'],
    subtypes: ['CLN1', 'CLN2', 'CLN3 Juvenile Batten', 'CLN4'],
    genesAndBiomarkers: ['CLN3', 'TPP1', 'Lysosome'],
    symptomsAndTraits: ['vision loss', 'childhood blindness', 'childhood dementia', 'seizures', 'cellular trash buildup'],
  },
  {
    matchKeys: ['angiosarcoma'],
    acronyms: ['AS'],
    commonNames: ['Vascular Wall Cancer', 'Blood Vessel Sarcoma'],
    synonyms: ['Hemangiosarcoma', 'Lymphangiosarcoma'],
    subtypes: ['Cutaneous Angiosarcoma', 'Breast Angiosarcoma'],
    genesAndBiomarkers: ['KDR', 'VEGFR2', 'CD31'],
    symptomsAndTraits: ['purple bruise like spot', 'bruise that does not heal', 'bleeding skin lesion', 'blood vessel tumor'],
  },
  {
    matchKeys: ['pompe disease', 'gsd ii'],
    acronyms: ['GSD II', 'GSD2'],
    commonNames: ['Acid Maltase Deficiency'],
    synonyms: ['Acid alpha-glucosidase deficiency', 'Glycogen storage disease type II'],
    subtypes: ['Infantile-Onset Pompe', 'Late-Onset Pompe'],
    genesAndBiomarkers: ['GAA', 'Acid alpha-glucosidase', 'Lysosomal glycogen'],
    symptomsAndTraits: ['floppy baby', 'enlarged heart', 'cardiomegaly', 'muscle weakness', 'breathing difficulties'],
  },
  {
    matchKeys: ['niemann pick', 'asmd', 'npc'],
    acronyms: ['ASMD', 'NPC'],
    commonNames: ['Childhood Alzheimer’s'],
    synonyms: ['Acid sphingomyelinase deficiency', 'Niemann-Pick type C'],
    subtypes: ['ASMD Type A', 'ASMD Type B', 'NPC1'],
    genesAndBiomarkers: ['SMPD1', 'NPC1', 'Sphingomyelin'],
    symptomsAndTraits: ['vertical gaze palsy', 'enlarged liver and spleen', 'cherry red spot', 'ataxia'],
  },
  {
    matchKeys: ['pheochromocytoma', 'pheo'],
    acronyms: ['PHEO', 'PGL', 'PPGL'],
    commonNames: ['Adrenaline Tumor'],
    synonyms: ['Adrenal medulla chromaffin tumor', 'Paraganglioma'],
    subtypes: ['Adrenal Pheochromocytoma', 'Extra-adrenal Paraganglioma'],
    genesAndBiomarkers: ['SDHB', 'Metanephrines', 'Catecholamines'],
    symptomsAndTraits: ['high blood pressure spikes', 'racing heart', 'palpitations', 'sweating', 'pounding headache'],
  },
  {
    matchKeys: ['poems syndrome', 'poems profile'],
    acronyms: ['POEMS'],
    commonNames: ['Crow-Fukase Syndrome'],
    synonyms: ['Polyneuropathy organomegaly endocrinopathy M-protein skin changes syndrome'],
    subtypes: ['Classic POEMS', 'Castleman-variant POEMS'],
    genesAndBiomarkers: ['VEGF', 'M-protein'],
    symptomsAndTraits: ['tingling numbness in feet', 'enlarged liver spleen', 'dark skin spots', 'leaky blood vessels'],
  },
];

export function rankBackendDiseases(diseases: any[], query: string): any[] {
  const rawQ = (query || '').trim();
  if (!rawQ) return diseases;

  const normQ = normalizeText(rawQ);
  const compactQ = normalizeCompact(rawQ);
  if (!normQ && !compactQ) return diseases;

  const scored: Array<{ disease: any; rank: number; score: number }> = [];

  for (const d of diseases) {
    const rawName = String(d.name || '').trim();
    const parenMatch = rawName.match(/\(([^)]+)\)/);
    const parenthesizedAlias = parenMatch ? parenMatch[1].trim() : '';
    const cleanName = rawName.replace(/\([^)]+\)/g, '').trim();
    const normName = normalizeText(cleanName);

    // Knowledge matching
    const k = BACKEND_KNOWLEDGE.find(e =>
      e.matchKeys.some(key => {
        const nk = normalizeText(key);
        if (normName === nk || (d.id && normalizeText(d.id) === nk)) return true;
        if (nk.length <= 4) return new RegExp(`\\b${nk}\\b`, 'i').test(normName);
        return normName.includes(nk);
      })
    );

    // Future template field parsing
    const commonNames: string[] = [
      ...(Array.isArray(d.commonNames) ? d.commonNames : typeof d.commonNames === 'string' ? d.commonNames.split(/[,;\n]+/) : []),
      ...(Array.isArray(d.alternativeNames) ? d.alternativeNames : typeof d.alternativeNames === 'string' ? d.alternativeNames.split(/[,;\n]+/) : []),
      ...(k?.commonNames || []),
    ].map(s => String(s).trim()).filter(Boolean);

    const synonyms: string[] = [
      parenthesizedAlias,
      ...(Array.isArray(d.synonyms) ? d.synonyms : typeof d.synonyms === 'string' ? d.synonyms.split(/[,;\n]+/) : []),
      ...(k?.synonyms || []),
    ].map(s => String(s).trim()).filter(Boolean);

    const acronyms: string[] = [
      ...(parenthesizedAlias.length <= 6 && parenthesizedAlias.toUpperCase() === parenthesizedAlias ? [parenthesizedAlias] : []),
      ...(k?.acronyms || []),
    ];

    const symptoms: string[] = [
      ...(k?.symptomsAndTraits || []),
      ...(Array.isArray(d.symptoms) ? d.symptoms : []),
    ];

    const genes: string[] = [
      ...(k?.genesAndBiomarkers || []),
    ];

    const overviewText = typeof d.overview === 'string'
      ? d.overview
      : typeof d.overview?.simple === 'string'
      ? `${d.overview.simple} ${d.overview.medical || ''}`
      : '';

    let bestRank: SearchRank | null = null;
    let bestScore = 0;

    // TIER 1: Exact official name
    if (normName === normQ) {
      bestRank = SearchRank.EXACT_OFFICIAL;
      bestScore = 1000;
    }
    // TIER 2: Exact common name or synonym
    else if (commonNames.some(cn => normalizeText(cn) === normQ)) {
      bestRank = SearchRank.EXACT_COMMON_SYNONYM;
      bestScore = 850;
    } else if (synonyms.some(syn => normalizeText(syn) === normQ)) {
      bestRank = SearchRank.EXACT_COMMON_SYNONYM;
      bestScore = 800;
    }
    // TIER 3: Partial name and synonym matches
    else if (normName.startsWith(normQ)) {
      bestRank = SearchRank.PARTIAL_NAME_SYNONYM;
      bestScore = 700;
    } else if (new RegExp(`\\b${normQ}`, 'i').test(normName)) {
      bestRank = SearchRank.PARTIAL_NAME_SYNONYM;
      bestScore = 670;
    } else if (normQ.length >= 5 && normName.includes(normQ)) {
      bestRank = SearchRank.PARTIAL_NAME_SYNONYM;
      bestScore = 640;
    } else if (commonNames.some(cn => normalizeText(cn).startsWith(normQ) || (normQ.length >= 5 && normalizeText(cn).includes(normQ)))) {
      bestRank = SearchRank.PARTIAL_NAME_SYNONYM;
      bestScore = 620;
    } else if (synonyms.some(syn => normalizeText(syn).startsWith(normQ) || (normQ.length >= 5 && normalizeText(syn).includes(normQ)))) {
      bestRank = SearchRank.PARTIAL_NAME_SYNONYM;
      bestScore = 600;
    }
    // TIER 4: Abbreviation and acronym matches
    else if (acronyms.some(acr => normalizeCompact(acr) === compactQ || normalizeText(acr) === normQ)) {
      bestRank = SearchRank.ACRONYM_ABBREVIATION;
      bestScore = 550;
    } else if (String(d.diseaseNumber) === rawQ || String(d.id) === normQ) {
      bestRank = SearchRank.ACRONYM_ABBREVIATION;
      bestScore = 500;
    }
    // TIER 5: Fuzzy spelling match
    else if (normQ.length >= 4 && (isFuzzyMatch(normQ, normName).matched || commonNames.some(cn => isFuzzyMatch(normQ, normalizeText(cn)).matched))) {
      bestRank = SearchRank.FUZZY_SPELLING;
      bestScore = 400;
    }
    // TIER 6: Related terminology, symptoms, and descriptive semantic match
    else if (symptoms.some(s => normalizeText(s).includes(normQ) || (normQ.length >= 4 && normalizeText(s).includes(normQ)))) {
      bestRank = SearchRank.RELATED_TERMINOLOGY;
      bestScore = 250;
    } else if (genes.some(g => normalizeCompact(g) === compactQ || normalizeText(g).includes(normQ))) {
      bestRank = SearchRank.RELATED_TERMINOLOGY;
      bestScore = 230;
    } else if (normalizeText(d.category || '').includes(normQ)) {
      bestRank = SearchRank.RELATED_TERMINOLOGY;
      bestScore = 200;
    } else if (normQ.length >= 4 && normalizeText(overviewText).includes(normQ)) {
      bestRank = SearchRank.RELATED_TERMINOLOGY;
      bestScore = 150;
    }

    if (bestRank !== null) {
      scored.push({ disease: d, rank: bestRank, score: bestScore });
    }
  }

  // Sort by rank ascending, then score descending, then name
  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (b.score !== a.score) return b.score - a.score;
    return String(a.disease.name || '').localeCompare(String(b.disease.name || ''));
  });

  return scored.map(s => s.disease);
}
