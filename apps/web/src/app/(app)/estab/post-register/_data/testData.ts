/** Shared fixtures for the post-register tests. */
import type { Cadre, Post, Proposal, Roster, RosterDetail } from "./types";

export const CADRE_ID = "11111111-1111-4111-8111-111111111111";
export const POST_ID = "22222222-2222-4222-8222-222222222222";
export const PROPOSAL_ID = "33333333-3333-4333-8333-333333333333";
export const ROSTER_ID = "44444444-4444-4444-8444-444444444444";
export const MAKER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const CHECKER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

export const cadre: Cadre = { id: CADRE_ID, code: "REV-A", name: "Revenue Service", serviceGroup: "Group A", status: "active" };

export const post: Post = {
  id: POST_ID,
  postNumber: "EST-2026-001",
  cadreId: CADRE_ID,
  designation: "Section Officer",
  payLevel: "Level 8",
  orgUnit: "Establishment Branch",
  office: "Secretariat",
  sanctionedCount: 12,
  postType: "permanent",
  status: "active",
  sanctionOrderRef: "GO/EST/2026/14",
  sanctionOrderDate: "2026-01-10",
  effectiveFrom: "2026-02-01",
  effectiveTo: null,
  annualPayPaise: "65000000",
  annualAllowancesPaise: "12500000",
  costBasis: "7th CPC mid-point",
};

export const proposal: Proposal = {
  id: PROPOSAL_ID,
  actionType: "create",
  targetPostId: null,
  newPostId: null,
  payload: { postNumber: "EST-2026-002", designation: "Assistant", payLevel: "Level 6", cadreId: CADRE_ID, sanctionedCount: 4 },
  sanctionOrderRef: "GO/EST/2026/22",
  effectiveDate: "2026-04-01",
  status: "pending",
  proposedBy: MAKER,
  proposedAt: "2026-03-01T05:30:00.000Z",
  decidedBy: null,
  decidedAt: null,
  decisionRemarks: null,
};

export const roster: Roster = { id: ROSTER_ID, cadreId: CADRE_ID, name: "Section Officer roster", model: "13_point", totalPoints: 13, status: "active" };

export const rosterDetail: RosterDetail = {
  roster,
  points: [
    { pointNo: 1, category: "UR", status: "vacant", postId: null, incumbentRef: null, filledOn: null, carriedFromYear: null },
    { pointNo: 2, category: "SC", status: "vacant", postId: null, incumbentRef: null, filledOn: null, carriedFromYear: null },
    { pointNo: 3, category: "OBC", status: "backlog", postId: null, incumbentRef: null, filledOn: null, carriedFromYear: null },
    { pointNo: 4, category: "ST", status: "filled", postId: null, incumbentRef: "EMP-104", filledOn: "2026-02-10", carriedFromYear: null },
  ],
  report: {
    byCategory: [
      { category: "UR", total: 1, filled: 0, vacant: 1, backlog: 0, carriedForward: 0 },
      { category: "SC", total: 1, filled: 0, vacant: 1, backlog: 0, carriedForward: 0 },
      { category: "ST", total: 1, filled: 1, vacant: 0, backlog: 0, carriedForward: 0 },
      { category: "OBC", total: 1, filled: 0, vacant: 0, backlog: 1, carriedForward: 0 },
    ],
    totals: { total: 4, filled: 1, vacant: 2, backlog: 1, carriedForward: 0 },
    nextPoint: 1,
  },
};
