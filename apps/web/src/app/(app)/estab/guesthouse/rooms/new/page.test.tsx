import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@/test-utils/intl-render";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

import NewGuesthouseRoomPage from "./page";

const GH_ID = "22222222-2222-2222-2222-222222222222";
const GUESTHOUSES = [{ id: GH_ID, name: "State Guest House", location: "Sector 5" }];

/** fetch mock: GET guesthouses returns `ghList`; POST /estab/rooms returns `postResponse()`. */
function mockFetch(opts: {
  ghList?: unknown;
  ghStatus?: number;
  postResponse?: () => Response;
  postCalls?: unknown[][];
}) {
  const { ghList = GUESTHOUSES, ghStatus = 200, postResponse, postCalls } = opts;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (init?.method === "POST") {
      postCalls?.push([url, init]);
      return Promise.resolve(postResponse ? postResponse() : new Response(JSON.stringify({ id: "rm1" }), { status: 202 }));
    }
    if (url.includes("/estab/guesthouses")) {
      return Promise.resolve(
        ghStatus === 200
          ? new Response(JSON.stringify({ data: ghList }), { status: 200 })
          : new Response(JSON.stringify({ message: "boom" }), { status: ghStatus }),
      );
    }
    return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
  });
}

describe("NewGuesthouseRoomPage — register a guest-house room (GAP-ESTAB-GUESTHOUSE-ROOM-NEW-01)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    push.mockClear();
    refresh.mockClear();
  });

  it("POSTs to /v1/estab/rooms with the chosen guest house, room no, type and capacity", async () => {
    const postCalls: unknown[][] = [];
    mockFetch({ postCalls });
    render(<NewGuesthouseRoomPage />);

    // The single guest house is pre-selected once the directory loads.
    const ghSelect = (await screen.findByLabelText(/Guest house/)) as HTMLSelectElement;
    await waitFor(() => expect(ghSelect.value).toBe(GH_ID));

    fireEvent.change(screen.getByLabelText(/Room number/), { target: { value: "201" } });
    fireEvent.change(screen.getByLabelText(/Room type/), { target: { value: "suite" } });
    fireEvent.change(screen.getByLabelText(/Capacity/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Register room" }));

    await waitFor(() => {
      const call = postCalls.find((c) => String(c[0]).includes("/v1/estab/rooms"));
      expect(call).toBeTruthy();
      const body = JSON.parse((call![1] as RequestInit).body as string);
      expect(body).toEqual({ guesthouseId: GH_ID, roomNo: "201", type: "suite", capacity: 3 });
    });
    // On accept it sends the clerk to the booking form, where the new room is now available.
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining("/estab/guesthouse/new")));
  });

  it("blocks submit and shows a field error when the room number is empty (no POST)", async () => {
    const postCalls: unknown[][] = [];
    mockFetch({ postCalls });
    render(<NewGuesthouseRoomPage />);
    await screen.findByLabelText(/Guest house/);

    fireEvent.click(screen.getByRole("button", { name: "Register room" }));

    expect(await screen.findByText(/Room number is required/)).toBeInTheDocument();
    expect(postCalls.filter((c) => String(c[0]).includes("/v1/estab/rooms")).length).toBe(0);
  });

  it("rejects a capacity outside 1–20 without POSTing", async () => {
    const postCalls: unknown[][] = [];
    mockFetch({ postCalls });
    render(<NewGuesthouseRoomPage />);
    const ghSelect = (await screen.findByLabelText(/Guest house/)) as HTMLSelectElement;
    await waitFor(() => expect(ghSelect.value).toBe(GH_ID));

    fireEvent.change(screen.getByLabelText(/Room number/), { target: { value: "202" } });
    fireEvent.change(screen.getByLabelText(/Capacity/), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Register room" }));

    expect(await screen.findByText(/Capacity must be a whole number from 1 to 20/)).toBeInTheDocument();
    expect(postCalls.filter((c) => String(c[0]).includes("/v1/estab/rooms")).length).toBe(0);
  });

  it("surfaces a duplicate-room (409) server error as an alert rather than crashing", async () => {
    mockFetch({
      postResponse: () =>
        new Response(JSON.stringify({ code: "ROOM_EXISTS", message: "room 201 already exists in this guesthouse" }), { status: 409 }),
    });
    render(<NewGuesthouseRoomPage />);
    const ghSelect = (await screen.findByLabelText(/Guest house/)) as HTMLSelectElement;
    await waitFor(() => expect(ghSelect.value).toBe(GH_ID));

    fireEvent.change(screen.getByLabelText(/Room number/), { target: { value: "201" } });
    fireEvent.click(screen.getByRole("button", { name: "Register room" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("with no guest house registered, the picker and submit are disabled and it says a guest house is needed first", async () => {
    mockFetch({ ghList: [] });
    render(<NewGuesthouseRoomPage />);

    expect(await screen.findByText(/No guest house is registered yet/)).toBeInTheDocument();
    const ghSelect = (await screen.findByLabelText(/Guest house/)) as HTMLSelectElement;
    expect(ghSelect.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Register room" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("treats a failed directory load as an error (not 'no guest houses')", async () => {
    mockFetch({ ghStatus: 500 });
    render(<NewGuesthouseRoomPage />);

    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No guest house is registered yet/)).toBeNull();
  });
});
