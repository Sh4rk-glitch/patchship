import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_DATA_DIR } from './store.js';
import { nowIso, readJson, writeJson, uid } from './util.js';

/**
 * Local persistent storage for early-access waitlist signups and
 * privacy-first micro-conversion analytics (zero third-party cookies).
 */

const ALLOWED_EVENTS = new Set([
  'sandbox_run',
  'cli_copy',
  'docs_view',
  'console_click',
  'policy_copy',
  'rollout_run',
  'waitlist_signup',
]);

export function createGrowthStore(dataDir = DEFAULT_DATA_DIR) {
  const waitlistPath = path.join(dataDir, 'waitlist.json');
  const analyticsPath = path.join(dataDir, 'analytics.json');

  function loadWaitlist() {
    if (!fs.existsSync(waitlistPath)) return { entries: [] };
    return readJson(waitlistPath);
  }

  function loadAnalytics() {
    if (!fs.existsSync(analyticsPath)) {
      return {
        counts: {
          sandbox_run: 0,
          cli_copy: 0,
          docs_view: 0,
          console_click: 0,
          policy_copy: 0,
          rollout_run: 0,
          waitlist_signup: 0,
        },
        updatedAt: nowIso(),
      };
    }
    return readJson(analyticsPath);
  }

  return {
    listWaitlist() {
      return loadWaitlist().entries;
    },
    addWaitlist({ email, company = '', apiUrl = '', repoCount = '' }) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        const err = new Error('Please enter a valid work email address.');
        err.status = 400;
        throw err;
      }
      const data = loadWaitlist();
      const existing = data.entries.find((e) => e.email === cleanEmail);
      if (existing) {
        existing.updatedAt = nowIso();
        if (company) existing.company = String(company).trim().slice(0, 120);
        if (apiUrl) existing.apiUrl = String(apiUrl).trim().slice(0, 200);
        if (repoCount) existing.repoCount = String(repoCount).trim().slice(0, 40);
        writeJson(waitlistPath, data);
        return { entry: existing, duplicate: true, total: data.entries.length };
      }
      const entry = {
        id: uid('lead'),
        email: cleanEmail,
        company: String(company || '').trim().slice(0, 120),
        apiUrl: String(apiUrl || '').trim().slice(0, 200),
        repoCount: String(repoCount || '').trim().slice(0, 40),
        createdAt: nowIso(),
      };
      data.entries.unshift(entry);
      writeJson(waitlistPath, data);
      this.track('waitlist_signup');
      return { entry, duplicate: false, total: data.entries.length };
    },
    getAnalytics() {
      return loadAnalytics();
    },
    track(eventName) {
      if (!ALLOWED_EVENTS.has(eventName)) return loadAnalytics();
      const data = loadAnalytics();
      data.counts[eventName] = (data.counts[eventName] || 0) + 1;
      data.updatedAt = nowIso();
      writeJson(analyticsPath, data);
      return data;
    },
  };
}
