import Link from "next/link";
import { DataSourceBadge } from "../../../_components/DataSourceBadge";
import { getGuesthouseBookings } from "../../../_data/loaders";
import { PageHeader, StatCard, StatGrid, EmptyState, RefreshErrorState, Button } from "../../../_components/ds";
import { toHumanError } from "@/lib/messages";
import { formatIndianDate, formatIndianDateTime } from "@/lib/formatters";
import { countGuesthouseStats } from "@/lib/estab/guesthouseStats";
import { getSessionRoles, getSessionUserId, ESTAB_DFA_DRAFTER_ROLES } from "@/lib/auth/roleGuard";
import { BookingsTable, type BookingRow } from "./BookingsTable";

// A booking instant carries a time of day; a bare calendar date (YYYY-MM-DD) does not, and is shown as
// the date it is rather than being read as midnight UTC and rendered as a made-up 05:30 am (GAP-ESTAB-GUESTHOUSE-03).
const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const bookingWhen = (v: string) => (BARE_DATE.test(v) ? formatIndianDate(v) : formatIndianDateTime(v));

export default async function GuesthousePage() {
  const { data: bookings, source } = await getGuesthouseBookings();
  const errored = source === "error";
  // GAP-ESTAB-GUESTHOUSE-01: check-in/out are estab-officer actions (server: ESTAB_ROLES).
  const canOperate = getSessionRoles().some((r) => ESTAB_DFA_DRAFTER_ROLES.includes(r));
  const { total, occupied, pendingApproval, upcoming } = countGuesthouseStats(bookings);

  const rows: BookingRow[] = bookings.map((b) => ({
    id: b.id,
    bookingNo: b.bookingNo,
    guest: `${b.guestName}${b.designation ? ` · ${b.designation}` : ""}`,
    department: b.department ?? "—",
    room: b.roomNo ?? b.roomType ?? "—",
    checkIn: bookingWhen(b.checkInDate),
    checkOut: bookingWhen(b.checkOutDate),
    status: b.status.replace(/_/g, " "),
    statusRaw: b.status,
    requestedBy: b.requestedBy,
  }));

  return (
    <>
      {source === "error" && <DataSourceBadge source={source} />}
      <PageHeader
        title="Guest House Management"
        subtitle="Room bookings, check-in and check-out."
        back="/estab"
        actions={
          <>
            {/* GAP-ESTAB-GUESTHOUSE-ROOM-NEW-01: register a room so bookings are possible
                (same roles the server lets add a room: ESTAB officer/admin). */}
            {canOperate && (
              <Link href="/estab/guesthouse/rooms/new" className="btn" style={{ minHeight: 44 }}>+ Register Room</Link>
            )}
            <Link href="/estab/guesthouse/new" className="btn primary" style={{ minHeight: 44 }}>+ New Booking</Link>
          </>
        }
      />
      {/* On a failed load the counts are computed from an empty list — show "—"
          rather than a fabricated 0 / 0%. */}
      <StatGrid>
        <StatCard icon="🏨" tone="good" label="Bookings" value={errored ? "—" : total.toLocaleString("en-IN")} />
        <StatCard icon="🛏️" tone="info" label="Checked in" value={errored ? "—" : occupied.toLocaleString("en-IN")} />
        <StatCard icon="📋" tone="warn" label="Awaiting check-in" value={errored ? "—" : pendingApproval.toLocaleString("en-IN")} />
        <StatCard icon="🧹" tone="good" label="Upcoming" value={errored ? "—" : upcoming.toLocaleString("en-IN")} />
      </StatGrid>
      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-h">
          <h3>Bookings</h3>
        </div>
        {errored ? (
          <div className="pad"><RefreshErrorState error={toHumanError("load", { area: "guest house bookings" })} /></div>
        ) : bookings.length === 0 ? (
          <EmptyState
            icon="🏨"
            title="No bookings found"
            message="Guest house bookings will appear here."
            action={
              <Link href="/estab/guesthouse/new">
                <Button type="button">+ New Booking</Button>
              </Link>
            }
          />
        ) : (
          <BookingsTable rows={rows} canOperate={canOperate} canApprove={canOperate} viewerId={getSessionUserId()} />
        )}
      </div>
    </>
  );
}
