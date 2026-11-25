/**
 * Phase 0 Security TDD Specification for Firestore Permanent History Rules.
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

const VALID_BASE_RECORD: Record<string, unknown> = {
  ownerId: 'user_alice',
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
    name: 'Unauthenticated create rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: null,
    parentExists: true,
    payload: VALID_BASE_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email spoof rejected',
    operation: 'create',
    path: '/users/user_alice',
    auth: { uid: 'user_alice', email_verified: false },
    parentExists: false,
    payload: { ownerId: 'user_alice', createdAt: 'REQUEST_TIME' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Identity spoofing ownerId rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, ownerId: 'user_bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-tenant read rejected',
    operation: 'get',
    path: '/users/user_bob/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Orphaned history record without parent user doc rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: false,
    payload: VALID_BASE_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow ghost field injection rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'History outcome tampering via update rejected',
    operation: 'update',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, status: 'WIN' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'History clearing via delete rejected',
    operation: 'delete',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized/poisoned document ID rejected',
    operation: 'create',
    path: `/users/user_alice/history_30s/${'a'.repeat(140)}`,
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: VALID_BASE_RECORD,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Out-of-bounds digit value poisoning rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, mainNum: 99, drawNum: -1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client-forged createdAt timestamp rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/30S_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, createdAt: 'CLIENT_FAKE_TIME' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Timeframe collection mismatch rejected',
    operation: 'create',
    path: '/users/user_alice/history_30s/1M_99979738874899947998',
    auth: { uid: 'user_alice', email_verified: true },
    parentExists: true,
    payload: { ...VALID_BASE_RECORD, timeframe: '1M' },
    expected: 'PERMISSION_DENIED',
  },
];
