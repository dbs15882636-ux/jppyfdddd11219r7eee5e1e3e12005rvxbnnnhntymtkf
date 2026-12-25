(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TiTSAI = root.TiTSAI || {};
    root.TiTSAI.LocalRetrieval = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var DEFAULT_BM25_K1 = 1.5;
  var DEFAULT_BM25_B = 0.75;
  var DEFAULT_RRF_K = 60;

  function normalizeText(text) {
    if (text === null || text === undefined) return "";
    var str = String(text);
    if (typeof str.normalize === "function") {
      str = str.normalize("NFKC");
    }
    return str.toLowerCase().trim();
  }

  /**
   * Unicode/Korean+English-friendly word tokenizer.
   * Extracts lowercase Unicode alphanumeric sequences.
   */
  function tokenize(text) {
    var norm = normalizeText(text);
    if (!norm) return [];
    var matches = norm.match(/[\p{L}\p{N}]+/gu);
    return matches ? matches : [];
  }

  /**
   * Extracts character n-grams (default 2..3) from normalized tokens.
   * Single-character tokens are preserved as 1-grams so short terms still match.
   */
  function extractNgrams(text, minN, maxN) {
    var lo = typeof minN === "number" && minN >= 1 ? Math.floor(minN) : 2;
    var hi = typeof maxN === "number" && maxN >= lo ? Math.floor(maxN) : 3;
    var tokens = tokenize(text);
    if (tokens.length === 0) return [];

    var grams = [];
    for (var t = 0; t < tokens.length; t++) {
      var tok = tokens[t];
      if (tok.length < lo) {
        grams.push(tok);
        continue;
      }
      var upper = tok.length < hi ? tok.length : hi;
      for (var n = lo; n <= upper; n++) {
        for (var i = 0; i <= tok.length - n; i++) {
          grams.push(tok.slice(i, i + n));
        }
      }
    }
    return grams;
  }

  function buildTermFreq(items) {
    var tf = Object.create(null);
    for (var i = 0; i < items.length; i++) {
      var term = items[i];
      tf[term] = (tf[term] || 0) + 1;
    }
    return tf;
  }

  function computeVectorNorm(tfMap) {
    var sumSq = 0;
    var keys = Object.keys(tfMap);
    for (var i = 0; i < keys.length; i++) {
      var v = tfMap[keys[i]];
      sumSq += v * v;
    }
    return Math.sqrt(sumSq);
  }

  function cosineSimilarityMaps(tfA, normA, tfB, normB) {
    if (!normA || !normB) return 0;
    var keysA = Object.keys(tfA);
    var keysB = Object.keys(tfB);
    var smaller = keysA.length <= keysB.length ? tfA : tfB;
    var larger = keysA.length <= keysB.length ? tfB : tfA;
    var smallKeys = keysA.length <= keysB.length ? keysA : keysB;

    var dot = 0;
    for (var i = 0; i < smallKeys.length; i++) {
      var k = smallKeys[i];
      if (Object.prototype.hasOwnProperty.call(larger, k)) {
        dot += smaller[k] * larger[k];
      }
    }
    if (dot === 0) return 0;
    return dot / (normA * normB);
  }

  /**
   * Direct cosine similarity helper between two strings using character 2~3-grams.
   */
  function ngramCosineSimilarity(textA, textB, minN, maxN) {
    var gramsA = extractNgrams(textA, minN, maxN);
    var gramsB = extractNgrams(textB, minN, maxN);
    if (gramsA.length === 0 || gramsB.length === 0) return 0;
    var tfA = buildTermFreq(gramsA);
    var tfB = buildTermFreq(gramsB);
    return cosineSimilarityMaps(
      tfA,
      computeVectorNorm(tfA),
      tfB,
      computeVectorNorm(tfB)
    );
  }

  /**
   * Reciprocal Rank Fusion (RRF): score(d) = sum(1 / (k + rank_i(d)))
   * rankLists: Array<Array<{ id: string|number } | string | number>>
   * Returns Array<{ id, score, ranks }> sorted descending by RRF score.
   */
  function simpleRRF(rankLists, k) {
    var rrfK = typeof k === "number" && k > 0 ? k : DEFAULT_RRF_K;
    if (!Array.isArray(rankLists) || rankLists.length === 0) return [];

    var scoreMap = Object.create(null);
    var idValueMap = Object.create(null);
    var ranksMap = Object.create(null);
    var firstSeenMap = Object.create(null);
    var orderCounter = 0;

    for (var listIdx = 0; listIdx < rankLists.length; listIdx++) {
      var list = rankLists[listIdx];
      if (!Array.isArray(list)) continue;
      var seenInList = Object.create(null);

      for (var rankIdx = 0; rankIdx < list.length; rankIdx++) {
        var entry = list[rankIdx];
        var rawId =
          entry && typeof entry === "object"
            ? entry.id !== undefined
              ? entry.id
              : entry.index
            : entry;
        if (rawId === undefined || rawId === null) continue;
        var key = typeof rawId + ":" + String(rawId);
        if (seenInList[key]) continue;
        seenInList[key] = true;

        var contribution = 1 / (rrfK + rankIdx + 1);
        if (!Object.prototype.hasOwnProperty.call(scoreMap, key)) {
          scoreMap[key] = 0;
          idValueMap[key] = rawId;
          ranksMap[key] = [];
          firstSeenMap[key] = orderCounter++;
        }
        scoreMap[key] += contribution;
        ranksMap[key].push({ listIndex: listIdx, rank: rankIdx + 1 });
      }
    }

    var results = [];
    var keys = Object.keys(scoreMap);
    for (var i = 0; i < keys.length; i++) {
      var kId = keys[i];
      results.push({
        id: idValueMap[kId],
        score: scoreMap[kId],
        ranks: ranksMap[kId],
        _order: firstSeenMap[kId]
      });
    }

    results.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return a._order - b._order;
    });

    for (var j = 0; j < results.length; j++) {
      delete results[j]._order;
    }

    return results;
  }

  function normalizeDocEntry(doc, idx) {
    if (typeof doc === "string") {
      return {
        id: idx,
        index: idx,
        text: doc,
        raw: doc
      };
    }
    var obj = doc && typeof doc === "object" ? doc : {};
    var text =
      obj.text !== undefined
        ? String(obj.text)
        : obj.content !== undefined
          ? String(obj.content)
          : "";
    var id = obj.id !== undefined ? obj.id : idx;
    return {
      id: id,
      index: idx,
      text: text,
      raw: doc
    };
  }

  /**
   * Builds a stateful, rebuildable local search index combining BM25 and
   * character 2~3-gram cosine similarity via simpleRRF.
   */
  function createIndex(docs, options) {
    var opts = options && typeof options === "object" ? options : {};
    var k1 = typeof opts.k1 === "number" ? opts.k1 : DEFAULT_BM25_K1;
    var b = typeof opts.b === "number" ? opts.b : DEFAULT_BM25_B;
    var rrfK = typeof opts.rrfK === "number" ? opts.rrfK : DEFAULT_RRF_K;
    var minN = typeof opts.minN === "number" ? opts.minN : 2;
    var maxN = typeof opts.maxN === "number" ? opts.maxN : 3;

    var state = {
      docs: [],
      avgdl: 0,
      df: Object.create(null),
      idf: Object.create(null)
    };

    function buildFrom(inputDocs) {
      var list = Array.isArray(inputDocs) ? inputDocs : [];
      var records = [];
      var df = Object.create(null);
      var totalTokens = 0;

      for (var i = 0; i < list.length; i++) {
        var norm = normalizeDocEntry(list[i], i);
        var tokens = tokenize(norm.text);
        var tf = buildTermFreq(tokens);
        var ngrams = extractNgrams(norm.text, minN, maxN);
        var ngramTf = buildTermFreq(ngrams);
        var ngramNorm = computeVectorNorm(ngramTf);

        totalTokens += tokens.length;
        var uniqueTerms = Object.keys(tf);
        for (var u = 0; u < uniqueTerms.length; u++) {
          var term = uniqueTerms[u];
          df[term] = (df[term] || 0) + 1;
        }

        records.push({
          id: norm.id,
          index: i,
          text: norm.text,
          raw: norm.raw,
          tokens: tokens,
          length: tokens.length,
          tf: tf,
          ngramTf: ngramTf,
          ngramNorm: ngramNorm
        });
      }

      var N = records.length;
      var avgdl = N > 0 ? totalTokens / N : 0;
      var idf = Object.create(null);
      var terms = Object.keys(df);
      for (var t = 0; t < terms.length; t++) {
        var termKey = terms[t];
        var docFreq = df[termKey];
        idf[termKey] = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      }

      state.docs = records;
      state.avgdl = avgdl;
      state.df = df;
      state.idf = idf;
    }

    buildFrom(docs);

    function scoreBM25(query) {
      var qTokens = tokenize(query);
      if (qTokens.length === 0 || state.docs.length === 0) return [];

      // Deduplicate query terms or accumulate term frequency in query
      var qUnique = Object.keys(buildTermFreq(qTokens));
      var avgdl = state.avgdl > 0 ? state.avgdl : 1;
      var ranked = [];

      for (var i = 0; i < state.docs.length; i++) {
        var d = state.docs[i];
        if (d.length === 0) continue;
        var score = 0;
        for (var j = 0; j < qUnique.length; j++) {
          var term = qUnique[j];
          var tf = d.tf[term] || 0;
          if (tf === 0) continue;
          var termIdf = state.idf[term] || 0;
          var denom = tf + k1 * (1 - b + b * (d.length / avgdl));
          score += termIdf * ((tf * (k1 + 1)) / denom);
        }
        if (score > 0) {
          ranked.push({
            id: d.id,
            index: d.index,
            score: score
          });
        }
      }

      ranked.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.index - b.index;
      });
      return ranked;
    }

    function scoreNgramCosine(query) {
      var qGrams = extractNgrams(query, minN, maxN);
      if (qGrams.length === 0 || state.docs.length === 0) return [];

      var qTf = buildTermFreq(qGrams);
      var qNorm = computeVectorNorm(qTf);
      var ranked = [];

      for (var i = 0; i < state.docs.length; i++) {
        var d = state.docs[i];
        var sim = cosineSimilarityMaps(d.ngramTf, d.ngramNorm, qTf, qNorm);
        if (sim > 0) {
          ranked.push({
            id: d.id,
            index: d.index,
            score: sim
          });
        }
      }

      ranked.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.index - b.index;
      });
      return ranked;
    }

    function searchIndex(query, topK) {
      var limit = typeof topK === "number" && topK > 0 ? Math.floor(topK) : 5;
      var qStr = normalizeText(query);
      if (!qStr || state.docs.length === 0) return [];

      var bm25List = scoreBM25(qStr);
      var ngramList = scoreNgramCosine(qStr);
      if (bm25List.length === 0 && ngramList.length === 0) return [];

      var bm25Map = Object.create(null);
      for (var i = 0; i < bm25List.length; i++) {
        bm25Map[bm25List[i].index] = bm25List[i].score;
      }

      var ngramMap = Object.create(null);
      for (var j = 0; j < ngramList.length; j++) {
        ngramMap[ngramList[j].index] = ngramList[j].score;
      }

      // Fuse by document index (guaranteed unique integer key)
      var bm25IdxList = bm25List.map(function (r) {
        return { id: r.index };
      });
      var ngramIdxList = ngramList.map(function (r) {
        return { id: r.index };
      });

      var fused = simpleRRF([bm25IdxList, ngramIdxList], rrfK);
      var out = [];
      var cap = Math.min(limit, fused.length);

      for (var m = 0; m < cap; m++) {
        var docIdx = fused[m].id;
        var rec = state.docs[docIdx];
        out.push({
          id: rec.id,
          index: rec.index,
          score: fused[m].score,
          bm25Score: bm25Map[docIdx] || 0,
          cosineScore: ngramMap[docIdx] || 0,
          doc: rec.raw
        });
      }
      return out;
    }

    function rebuild(newDocs) {
      buildFrom(newDocs);
      return api;
    }

    function addDocument(doc) {
      var rawDocs = state.docs.map(function (d) {
        return d.raw;
      });
      rawDocs.push(doc);
      buildFrom(rawDocs);
      return api;
    }

    function removeDocument(id) {
      var rawDocs = [];
      for (var i = 0; i < state.docs.length; i++) {
        if (state.docs[i].id !== id) {
          rawDocs.push(state.docs[i].raw);
        }
      }
      buildFrom(rawDocs);
      return api;
    }

    function size() {
      return state.docs.length;
    }

    var api = {
      search: searchIndex,
      scoreBM25: scoreBM25,
      scoreNgramCosine: scoreNgramCosine,
      rebuild: rebuild,
      addDocument: addDocument,
      removeDocument: removeDocument,
      size: size
    };

    return api;
  }

  /**
   * Convenience search helper accepting either an existing index or a docs array.
   */
  function search(indexOrDocs, query, topK, options) {
    if (indexOrDocs && typeof indexOrDocs.search === "function") {
      return indexOrDocs.search(query, topK);
    }
    var idx = createIndex(indexOrDocs, options);
    return idx.search(query, topK);
  }

  return {
    DEFAULT_BM25_K1: DEFAULT_BM25_K1,
    DEFAULT_BM25_B: DEFAULT_BM25_B,
    DEFAULT_RRF_K: DEFAULT_RRF_K,
    tokenize: tokenize,
    extractNgrams: extractNgrams,
    ngramCosineSimilarity: ngramCosineSimilarity,
    simpleRRF: simpleRRF,
    createIndex: createIndex,
    search: search
  };
});
