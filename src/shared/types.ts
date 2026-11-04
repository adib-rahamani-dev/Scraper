export type MapSourceId = 'google-maps' | 'neshan' | 'balad';

export type BuiltInSourceId = 'divar' | 'sheypoor' | 'iran-tejarat' | 'niyazban' | MapSourceId | 'avval';

export type SourceId = 'auto' | BuiltInSourceId | 'niaz' | 'generic';

export type SourceCatalogItem = {
  id: BuiltInSourceId;
  label: string;
  description: string;
  homepage: string;
  supportsCity: boolean;
  access: 'public-phone' | 'manual-only' | 'browser-only';
  captureMode: 'browser-metadata' | 'public-html' | 'selected-business' | 'directory-review';
  capabilityLabel: string;
  searchMethod: 'url' | 'onsite';
};

export type TopicCampaignResult = {
  topic: string;
  city: string;
  campaign: Campaign;
  projects: Project[];
  runs: Run[];
};

export type Campaign = {
  id: number;
  topic: string;
  city: string;
  region: string;
  sources: BuiltInSourceId[];
  projectCount: number;
  runningRuns: number;
  completedRuns: number;
  failedRuns: number;
  progress: number;
  leadsFound: number;
  status: 'queued' | 'running' | 'completed' | 'partial' | 'failed';
  createdAt: string;
};

export type Project = {
  id: number;
  campaignId: number | null;
  name: string;
  targetUrl: string;
  source: SourceId;
  city: string;
  keywords: string[];
  maxPages: number;
  delayMs: number;
  status: 'ready' | 'running' | 'paused';
  createdAt: string;
  updatedAt: string;
};

export type Lead = {
  id: number;
  projectId: number;
  source: string;
  title: string;
  phone: string;
  phoneMasked: string;
  city: string;
  category: string;
  url: string;
  score: number;
  status: 'new' | 'qualified' | 'contacted' | 'excluded';
  isBusiness: boolean;
  discoveredAt: string;
  description?: string;
  address?: string;
  website?: string;
  contactSource?: string;
  contactBasis?: string;
  verifiedAt?: string;
  provenance?: BusinessContactProvenance[];
};

export type BusinessContactProvenance = {
  source: MapSourceId;
  url: string;
  title: string;
  observedAt: string;
  contactSource: 'visible-public-business';
};

export type BusinessContactInput = {
  source: MapSourceId;
  title: string;
  url: string;
  phone: string;
  category: string;
  address: string;
  city: string;
  website: string;
  description: string;
  contactSource: 'visible-public-business';
  confirmed: true;
};

export type BusinessContact = Lead & {
  description: string;
  address: string;
  website: string;
  contactSource: 'visible-public-business';
  contactBasis: 'public-business';
  verifiedAt: string;
  provenance: BusinessContactProvenance[];
};

export type Run = {
  id: number;
  projectId: number;
  projectName: string;
  status: 'queued' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled';
  pagesScanned: number;
  leadsFound: number;
  duplicatesSkipped: number;
  blockedPages: number;
  progress: number;
  message: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type DashboardData = {
  insights?: {
    timeZone: string;
    publicLeads: number;
    capturedAds: number;
    withPhone: number;
    withoutPhone: number;
    repeatedPhones: number;
    weekCurrent: number;
    weekPrevious: number;
    recentDays: Array<{day: string; count: number}>;
    cities: Array<{city: string; count: number}>;
    leadStatuses: Array<{status: string; count: number}>;
    publicRuns: Array<{status: string; count: number}>;
    captureRuns: Array<{status: string; count: number}>;
  };
  stats: {
    totalLeads: number;
    todayLeads: number;
    activeProjects: number;
    runningJobs: number;
    uniquePhones: number;
    averageScore: number;
  };
  recentLeads: Lead[];
  recentRuns: Run[];
  sourceCounts: Array<{ source: string; count: number }>;
  dailyCounts: Array<{ day: string; count: number }>;
};

export interface RateLimitConfig {
  crawlDelayMs: number;
  maxConcurrency: number;
  maxPagesPerJob: number;
  browserIntervalMs: number;
  maxLoginAttempts: number;
  lockoutMinutes: number;
}
