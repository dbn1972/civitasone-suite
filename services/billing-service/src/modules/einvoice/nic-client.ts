/**
 * NIC e-Invoice API client — FAIL-CLOSED (DEF-19).
 *
 * EINVOICE_MODE selects the behaviour; there is deliberately NO silent default to mock:
 *   - "live"                : OAuth2 client_credentials against the NIC IRP (real IRNs).
 *   - "mock"                : explicit opt-in for dev/test only. Output is unmistakably NON-GSTN
 *                             (irn/ack/QR all carry MOCK_WATERMARK; the irn is not a 64-hex IRN) and
 *                             assertEInvoiceMode() refuses it when NODE_ENV=production.
 *   - unset / anything else : "disabled". generateIrn/cancelIrn/getIrnByDocNo throw
 *                             EInvoiceNotLiveError, so no invoice can carry an IRN GSTN did not issue.
 *
 * assertEInvoiceMode() is called at process start (index.ts, worker.ts).
 */

export type EInvoiceMode = "live" | "mock" | "disabled";

/** Prefix on every mock-produced IRN / ack number / QR payload. Never appears in a real GSTN response. */
export const MOCK_WATERMARK = "MOCK-NOT-GSTN";

export class EInvoiceNotLiveError extends Error {
  readonly code = "EINVOICE_NOT_LIVE";
  constructor(mode: EInvoiceMode) {
    super(
      `e-Invoice is not live (EINVOICE_MODE=${mode === "disabled" ? "unset/invalid" : mode}); ` +
        "refusing to produce an IRN. Set EINVOICE_MODE=live with NIC credentials to enable.",
    );
    this.name = "EInvoiceNotLiveError";
  }
}

/** Resolve the mode from the environment, read lazily so config/test changes are honoured. */
export function getEInvoiceMode(env: NodeJS.ProcessEnv = process.env): EInvoiceMode {
  const raw = (env.EINVOICE_MODE ?? "").trim().toLowerCase();
  if (raw === "live") return "live";
  if (raw === "mock") return "mock";
  return "disabled";
}

/**
 * Startup assertion. Throws when the configuration could let a fake IRN reach a real invoice:
 *  - mock mode under NODE_ENV=production;
 *  - live mode without NIC credentials.
 * "disabled" is allowed (every call fails closed) but is logged so ops can see it.
 */
export function assertEInvoiceMode(
  env: NodeJS.ProcessEnv = process.env,
  log: { warn: (o: unknown, m: string) => void } = { warn: () => undefined },
): EInvoiceMode {
  const mode = getEInvoiceMode(env);
  if (mode === "mock" && env.NODE_ENV === "production") {
    throw new Error("EINVOICE_MODE=mock is forbidden when NODE_ENV=production (would emit non-GSTN IRNs)");
  }
  if (mode === "live") {
    const missing = ["EINVOICE_CLIENT_ID", "EINVOICE_CLIENT_SECRET", "EINVOICE_GSTIN"].filter((k) => !env[k]);
    if (missing.length > 0) throw new Error(`EINVOICE_MODE=live requires ${missing.join(", ")}`);
  }
  if (mode === "disabled") {
    log.warn({ mode }, "e-Invoice disabled: EINVOICE_MODE is not 'live'; IRN generation fails closed");
  } else if (mode === "mock") {
    log.warn({ mode }, `e-Invoice MOCK mode: IRNs/QRs are watermarked ${MOCK_WATERMARK} and are NOT GSTN-issued`);
  }
  return mode;
}

function requireUsable(): "live" | "mock" {
  const mode = getEInvoiceMode();
  if (mode === "disabled") throw new EInvoiceNotLiveError(mode);
  if (mode === "mock" && process.env.NODE_ENV === "production") throw new EInvoiceNotLiveError(mode);
  return mode;
}

// ── Types ─────────────────────────────────────────────────────────

export type EInvoicePayload = {
  version: "1.1";
  tranDtls: { taxSch: "GST"; supTyp: "B2B" | "B2C" | "SEZWP" | "SEZWOP" | "EXPWP" | "EXPWOP"; regRev: "N" };
  docDtls: { typ: "INV" | "CRN" | "DBN"; no: string; dt: string };
  sellerDtls: { gstin: string; lglNm: string; addr1: string; loc: string; pin: number; stcd: string };
  buyerDtls: { gstin: string; lglNm: string; addr1: string; loc: string; pin: number; stcd: string; pos: string };
  itemList: Array<{
    slNo: string; prdDesc: string; isServc: "Y" | "N"; hsnCd: string;
    qty: number; unit: string; unitPrice: number; totAmt: number;
    gstRt: number; igstAmt: number; cgstAmt: number; sgstAmt: number;
    totItemVal: number;
  }>;
  valDtls: { assVal: number; cgstVal: number; sgstVal: number; igstVal: number; totInvVal: number };
};

export type GenerateIrnResponse = {
  irn: string;
  ackNo: string;
  ackDate: string;
  signedInvoice: string;
  signedQrCode: string;
};

export type CancelIrnResponse = {
  success: boolean;
  cancelDate: string;
};

export type GetIrnResponse = {
  irn: string;
  ackNo: string;
  ackDate: string;
  status: string;
  docNo: string;
};

// ── Config ────────────────────────────────────────────────────────

const EINVOICE_API_URL = process.env.EINVOICE_API_URL ?? "https://einv-apisandbox.nic.in";
const EINVOICE_CLIENT_ID = process.env.EINVOICE_CLIENT_ID ?? "";
const EINVOICE_CLIENT_SECRET = process.env.EINVOICE_CLIENT_SECRET ?? "";
const EINVOICE_GSTIN = process.env.EINVOICE_GSTIN ?? "";
const EINVOICE_TIMEOUT_MS = Number(process.env.EINVOICE_TIMEOUT_MS) || 15000;

/**
 * One deadline covers the whole exchange: connect, headers AND body read (the
 * `handle` callback must perform every res.text()/res.json()). A NIC endpoint
 * that sends headers and then stalls the body therefore cannot hang the consumer.
 * The abort signal tears down a real socket; the race guarantees the rejection
 * even if the body stream ignores the signal.
 */
async function nicCall<T>(
  url: string,
  init: RequestInit,
  handle: (res: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`NIC request timed out after ${EINVOICE_TIMEOUT_MS}ms`));
    }, EINVOICE_TIMEOUT_MS);
  });
  const work = (async () => handle(await fetch(url, { ...init, signal: controller.signal })))();
  work.catch(() => undefined); // loser of the race must not surface as unhandled
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// ── Token cache (1h TTL) ──────────────────────────────────────────

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAuthToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }

  return nicCall(`${EINVOICE_API_URL}/eivital/v1.04/auth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "client_id": EINVOICE_CLIENT_ID,
      "client_secret": EINVOICE_CLIENT_SECRET,
      "gstin": EINVOICE_GSTIN,
    },
    body: JSON.stringify({
      userName: EINVOICE_CLIENT_ID,
      password: EINVOICE_CLIENT_SECRET,
      appKey: EINVOICE_CLIENT_ID,
    }),
  }, async (res) => {
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`NIC auth failed (${res.status}): ${text}`);
    }

    const data = await res.json() as { authToken: string; tokenExpiry: number };
    // NIC returns tokenExpiry in seconds; cache with 5-minute safety margin
    const ttlMs = (data.tokenExpiry - 300) * 1000;
    cachedToken = { token: data.authToken, expiresAt: Date.now() + ttlMs };
    return cachedToken.token;
  });
}

// ── Mock helpers (watermarked, NON-GSTN) ─────────────────────────

function mockIrn(docNo: string): string {
  // Deliberately NOT a valid 64-hex IRN: carries the watermark so it can never be mistaken for a real one.
  return `${MOCK_WATERMARK}-IRN-${docNo.replace(/[^a-zA-Z0-9]/g, "")}`;
}

function mockGenerateResponse(payload: EInvoicePayload): GenerateIrnResponse {
  const irn = mockIrn(payload.docDtls.no);
  return {
    irn,
    ackNo: `${MOCK_WATERMARK}-ACK-${payload.docDtls.no.slice(-4)}`,
    ackDate: new Date().toISOString(),
    signedInvoice: JSON.stringify({ ...payload, irn, _mock: true, _watermark: `${MOCK_WATERMARK}: not issued by GSTN` }),
    signedQrCode: `${MOCK_WATERMARK}-QR:${payload.docDtls.no}`,
  };
}

// ── Public API ────────────────────────────────────────────────────

export async function generateIrn(payload: EInvoicePayload): Promise<GenerateIrnResponse> {
  if (requireUsable() === "mock") {
    return mockGenerateResponse(payload);
  }

  const token = await getAuthToken();
  return nicCall(`${EINVOICE_API_URL}/eicore/v1.03/Invoice`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "gstin": EINVOICE_GSTIN,
      "client_id": EINVOICE_CLIENT_ID,
    },
    body: JSON.stringify(payload),
  }, async (res) => {
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`NIC generateIrn failed (${res.status}): ${text}`);
    }

    const data = await res.json() as {
      Irn: string; AckNo: string; AckDt: string; SignedInvoice: string; SignedQRCode: string;
    };

    return {
      irn: data.Irn,
      ackNo: data.AckNo,
      ackDate: data.AckDt,
      signedInvoice: data.SignedInvoice,
      signedQrCode: data.SignedQRCode,
    };
  });
}

export async function cancelIrn(irn: string, reason: string): Promise<CancelIrnResponse> {
  if (requireUsable() === "mock") {
    return { success: true, cancelDate: new Date().toISOString() };
  }

  const token = await getAuthToken();
  return nicCall(`${EINVOICE_API_URL}/eicore/v1.03/Invoice/Cancel`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "gstin": EINVOICE_GSTIN,
      "client_id": EINVOICE_CLIENT_ID,
    },
    body: JSON.stringify({ Irn: irn, CnlRsn: "1", CnlRem: reason }),
  }, async (res) => {
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`NIC cancelIrn failed (${res.status}): ${text}`);
    }

    const data = await res.json() as { CancelDate: string };
    return { success: true, cancelDate: data.CancelDate };
  });
}

export async function getIrnByDocNo(gstin: string, docNo: string, fy: string): Promise<GetIrnResponse> {
  if (requireUsable() === "mock") {
    return {
      irn: mockIrn(docNo),
      ackNo: `${MOCK_WATERMARK}-ACK-${docNo.slice(-4)}`,
      ackDate: new Date().toISOString(),
      status: "ACT",
      docNo,
    };
  }

  const token = await getAuthToken();
  return nicCall(`${EINVOICE_API_URL}/eicore/v1.03/Invoice/irnbydocdetails?doctype=INV&docnum=${encodeURIComponent(docNo)}&docdate=${fy}`, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "gstin": gstin,
      "client_id": EINVOICE_CLIENT_ID,
    },
  }, async (res) => {
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`NIC getIrnByDocNo failed (${res.status}): ${text}`);
    }

    const data = await res.json() as { Irn: string; AckNo: string; AckDt: string; Status: string; DocNo: string };
    return {
      irn: data.Irn,
      ackNo: data.AckNo,
      ackDate: data.AckDt,
      status: data.Status,
      docNo: data.DocNo,
    };
  });
}
