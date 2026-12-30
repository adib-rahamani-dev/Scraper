import type { Express } from 'express';
import { db, listLeads } from './db.js';
import { buildDailyTopDigest, scoreLeadWithExplanation } from '../shared/lead-scoring.js';

export function installLeadScoringRoutes(app: Express): void {
  app.get('/api/leads/scoring/digest', (req, res) => {
    const limit = Number(req.query.limit) || 20;
    const minScore = Number(req.query.minScore) || 0;
    const wantedCity = typeof req.query.city === 'string' ? req.query.city : '';
    const wantedCategory = typeof req.query.category === 'string' ? req.query.category : '';
    const keywords = typeof req.query.keywords === 'string'
      ? req.query.keywords.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const leads = listLeads({ excludeDemo: true, limit: 10000 });
    const items = buildDailyTopDigest(leads, { wantedCity, wantedCategory, keywords, limit, minScore });
    res.json({
      generatedAt: new Date().toISOString(),
      totalEvaluated: leads.filter((l) => !l.isDemo && l.status !== 'excluded').length,
      hotCount: items.filter((i) => i.explanation.tier === 'hot').length,
      items: items.map(({ lead, explanation }) => ({
        lead,
        score: explanation.score,
        tier: explanation.tier,
        tierLabelFa: explanation.tierLabelFa,
        summaryFa: explanation.summaryFa,
        reasonsFa: explanation.reasonsFa,
        factors: explanation.factors,
      })),
    });
  });

  app.get('/api/leads/:id/score-detail', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'شناسه سرنخ معتبر نیست.' });
    const lead = listLeads({ limit: 50000 }).find((l) => l.id === id);
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    const wantedCity = typeof req.query.city === 'string' ? req.query.city : '';
    const wantedCategory = typeof req.query.category === 'string' ? req.query.category : '';
    res.json(scoreLeadWithExplanation(lead, { wantedCity, wantedCategory }));
  });

  app.post('/api/leads/scoring/recompute', (req, res) => {
    const body = (req.body ?? {}) as { wantedCity?: string; wantedCategory?: string; keywords?: string[] };
    const leads = listLeads({ limit: 50000 });
    const stmt = db.prepare('UPDATE leads SET score = ? WHERE id = ?');
    let updated = 0;
    for (const lead of leads) {
      const result = scoreLeadWithExplanation(lead, {
        wantedCity: body.wantedCity,
        wantedCategory: body.wantedCategory,
        keywords: Array.isArray(body.keywords) ? body.keywords : [],
      });
      if (result.score !== lead.score) {
        stmt.run(result.score, lead.id);
        updated++;
      }
    }
    res.json({ ok: true, evaluated: leads.length, updated });
  });
}
