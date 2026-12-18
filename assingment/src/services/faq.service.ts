import type { DataService } from "../data/data.service.js";
import type { AuthorizationService } from "./authorization.service.js";
import type { FaqPublic, FaqRecord, Role } from "../types.js";
import {
  normalizeWhitespaceAndLower,
  requireNonEmptyString,
} from "../utils/validation.utils.js";

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "am",
  "was",
  "were",
  "be",
  "do",
  "does",
  "did",
  "can",
  "could",
  "would",
  "should",
  "will",
  "i",
  "my",
  "me",
  "we",
  "our",
  "you",
  "your",
  "they",
  "their",
  "it",
  "its",
  "what",
  "when",
  "where",
  "who",
  "why",
  "how",
  "to",
  "for",
  "of",
  "in",
  "on",
  "at",
  "with",
  "from",
  "by",
  "about",
  "there",
  "any",
  "and",
  "or",
  "if",
  "get",
  "have",
  "has",
  "much",
  "many",
  "alcovia",
]);

function stemToken(token: string): string {
  if (token.endsWith("ing") && token.length > 5) {
    return token.slice(0, -3);
  }
  if (token.endsWith("ies") && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith("es") && token.length > 4) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && token.length > 3) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenize(text: string, removeStopWords: boolean): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .trim();
  if (!cleaned) {
    return [];
  }
  const tokens = cleaned.split(/\s+/);
  const filtered = removeStopWords
    ? tokens.filter((t) => !STOP_WORDS.has(t))
    : tokens;
  return [...new Set(filtered.map(stemToken))];
}

function resolveSupersedingFaqs(faqs: FaqRecord[]): FaqRecord[] {
  // When two FAQs ask the exact same question (e.g. F002 vs F017, F003 vs F018),
  // keep only the most recently updated entry so contradictory answers are not returned.
  const latestByQuestion = new Map<string, FaqRecord>();
  for (const faq of faqs) {
    const key = `${faq.audience}::${normalizeWhitespaceAndLower(faq.question)}`;
    const existing = latestByQuestion.get(key);
    if (!existing || faq.updated_at > existing.updated_at) {
      latestByQuestion.set(key, faq);
    }
  }
  return [...latestByQuestion.values()];
}

export class FaqService {
  constructor(
    private readonly dataService: DataService,
    private readonly authService: AuthorizationService
  ) {}

  public searchFaqs(
    callerId: string,
    role: Role,
    args: Record<string, unknown>
  ): { results: FaqPublic[] } {
    this.authService.verifyCaller(callerId, role);

    const rawQuery = requireNonEmptyString(args["query"], "query");
    const normalizedQuery = normalizeWhitespaceAndLower(rawQuery);

    let queryTokens = tokenize(rawQuery, true);
    if (queryTokens.length === 0) {
      queryTokens = tokenize(rawQuery, false);
    }
    if (queryTokens.length === 0) {
      return { results: [] };
    }

    const audienceAllowed = this.dataService
      .getFaqs()
      .filter((faq) => role === "coach" || faq.audience !== "internal");

    const candidates = resolveSupersedingFaqs(audienceAllowed);

    interface ScoredFaq {
      faq: FaqRecord;
      score: number;
    }

    const scored: ScoredFaq[] = [];

    for (const faq of candidates) {
      const qNorm = normalizeWhitespaceAndLower(faq.question).replace(/[?.,!]/g, "");
      const aNorm = normalizeWhitespaceAndLower(faq.answer);
      const qTokens = new Set(tokenize(faq.question, true));
      const aTokens = new Set(tokenize(faq.answer, true));
      const cTokens = new Set(tokenize(faq.category, false));

      let questionMatches = 0;
      let answerMatches = 0;
      let categoryMatches = 0;

      for (const token of queryTokens) {
        if (qTokens.has(token)) {
          questionMatches += 1;
        }
        if (aTokens.has(token)) {
          answerMatches += 1;
        }
        if (cTokens.has(token)) {
          categoryMatches += 1;
        }
      }

      const uniqueMatchedTokens = new Set<string>();
      for (const token of queryTokens) {
        if (qTokens.has(token) || aTokens.has(token) || cTokens.has(token)) {
          uniqueMatchedTokens.add(token);
        }
      }

      if (uniqueMatchedTokens.size === 0) {
        continue;
      }

      // Require sufficient coverage so unrelated queries with one incidental word don't return noise
      const coverage = uniqueMatchedTokens.size / queryTokens.length;
      if (queryTokens.length >= 3 && coverage < 0.34 && questionMatches === 0) {
        continue;
      }

      let score =
        questionMatches * 3 +
        answerMatches * 1.5 +
        categoryMatches * 0.75 +
        coverage * 2;

      const cleanQuery = normalizedQuery.replace(/[?.,!]/g, "");
      if (qNorm === cleanQuery) {
        score += 10;
      } else if (qNorm.includes(cleanQuery) || cleanQuery.includes(qNorm)) {
        score += 5;
      } else if (aNorm.includes(cleanQuery)) {
        score += 2;
      }

      if (score >= 2.0) {
        scored.push({ faq, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      if (b.faq.updated_at !== a.faq.updated_at) {
        return b.faq.updated_at.localeCompare(a.faq.updated_at);
      }
      return a.faq.faq_id.localeCompare(b.faq.faq_id);
    });

    return {
      results: scored.map(({ faq }) => ({
        faq_id: faq.faq_id,
        question: faq.question,
        answer: faq.answer,
        updated_at: faq.updated_at,
      })),
    };
  }
}
