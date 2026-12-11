import { Badge, Card, Hash, fmt, useData } from "../../shared/lib.jsx";
import { describeEvent } from "../../shared/events.js";
import { api } from "./api.js";

const HIDDEN = new Set(["Approval", "ApprovalForAll", "RoleGranted", "Transfer", "TransferSingle"]);

export default function ActivityFeed({ context, limit = 50, compact = false }) {
  const events = useData(() => api.get("/activity"), [], 4000);
  const rows = (events.data ?? []).filter((event) => compact ? !HIDDEN.has(event.event) : event.event !== "RoleGranted").slice(0, limit);
  const body = (
    <div>
      {events.data && rows.length === 0 && <div className="empty">No on-chain activity yet</div>}
      {!events.data && <div className="empty">Loading…</div>}
      {rows.map((event) => {
        const view = describeEvent(event, context);
        return (
          <div className="event" key={event._id}>
            <div>
              <Badge tone={view.tone}>{view.title}</Badge>
              <div className="faint" style={{ marginTop: 4 }}>{fmt.time(event.timestamp)}</div>
            </div>
            <div>{view.text}</div>
            <div style={{ textAlign: "right" }}>
              <Hash value={event.txHash} size={6} />
              <div className="faint">block {event.blockNumber}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
  return compact ? body : <Card>{body}</Card>;
}
