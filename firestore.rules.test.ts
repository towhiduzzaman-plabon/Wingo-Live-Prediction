/**
 * Phase 0 Security TDD Specification for Firestore Permanent History Rules
 * (Both Legacy Per-User & Unified Shared Global Permanent History).
 * Verifies all "Dirty Dozen" payloads are rejected with PERMISSION_DENIED.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  parentExists: boolean;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

const VALID_SHARED_RECORD: Record<string, unknown> = {
  workspaceId: 'global',
  visibility: 'shared',
  createdBy: 'user_alice',
  timeframe: '30S',
  period: '20261125100052001',
  shortP: '#52001',
  bs: 'BIG',
  isSkipped: false,
  color: 'GREEN',
  violet: false,
  mainNum: 7,
  oppNum: 9,
  engineUsed: 'S1',
  stepNum: 1,
  betAmt: 25,
  drawNum: 7,
  drawBS: 'BIG',
  isJackpot: true,
  pnlDelta: 24,
  status: 'WIN_JACK',
  timestamp: 1764089000000,
  createdAt: 'REQUEST_TIME',
};

export const DIRTY_DOZEN_TESTS: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated create on shared history rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: null,
    parentExists: true,
    payload: VALID_SHARED_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email spoof rejected',
    operation: 'create',
    path: '/shared_workspaces/global',
    auth: { uid: 'user_alice', email_verified: false },
    parentExists: false,
    payload: {
      workspaceId: 'global',
      visibility: 'shared',
      createdBy: 'user_alice',
      createdAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Author identity spoofing createdBy rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, createdBy: 'user_bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Rogue non-global workspace creation rejected',
    operation: 'create',
    path: '/shared_workspaces/evil_room',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: false,
    payload: {
      workspaceId: 'evil_room',
      visibility: 'shared',
      createdBy: 'user_alice',
      createdAt: 'REQUEST_TIME',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Orphaned shared history record without Master Gate parent rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: false,
    payload: VALID_SHARED_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow ghost field & PII injection rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, email: 'leak@test.com', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shared history outcome tampering via update rejected',
    operation: 'update',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, status: 'WIN' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Shared history clearing via delete rejected',
    operation: 'delete',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized/poisoned document ID rejected',
    operation: 'create',
    path: `/shared_workspaces/global/history_30s/${'a'.repeat(140)}`,
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: VALID_SHARED_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Out-of-bounds digit & visibility poisoning rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, mainNum: 99, visibility: 'private' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client-forged createdAt timestamp rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, createdAt: 'CLIENT_FAKE_TIME' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Timeframe collection mismatch rejected',
    operation: 'create',
    path: '/shared_workspaces/global/history_30s/1M_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_SHARED_RECORD, timeframe: '1M' },
    expected: 'PERMISSION_DENIED',
  },
];
