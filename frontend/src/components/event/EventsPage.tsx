import { useState } from "react";
import { EVENT_TYPES } from "@fm/shared";
import { useCan, useCid } from "../../hooks/useSession";
import { Field, PageHeader } from "../common/ui";
import { EventList } from "./EventList";

/** Z6/U10: dziennik zdarzeń zboru z filtrami i cofaniem. */
export function EventsPage() {
  const cid = useCid();
  const can = useCan();
  const [type, setType] = useState("");
  const [security, setSecurity] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const filter = {
    type: type || undefined,
    security: security || undefined,
    from: from ? new Date(from).toISOString() : undefined,
    to: to ? new Date(new Date(to).getTime() + 86_400_000).toISOString() : undefined,
  };
  return (
    <>
      <PageHeader title="Dziennik zmian" description="Każda operacja w zborze. Cofnięcie dopisuje nowe zdarzenie – historia nigdy nie znika." />
      <div className="filters">
        <Field label="Typ">
          {(p) => (
            <select {...p} className="select" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">Wszystkie</option>
              {EVENT_TYPES.map((e) => (
                <option key={e.code} value={e.code}>
                  {e.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {can("events.readSecurity") ? (
          <Field label="Rodzaj">
            {(p) => (
              <select {...p} className="select" value={security} onChange={(e) => setSecurity(e.target.value)}>
                <option value="">Wszystkie</option>
                <option value="false">Operacje</option>
                <option value="true">Bezpieczeństwo</option>
              </select>
            )}
          </Field>
        ) : null}
        <Field label="Od">{(p) => <input {...p} type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="Do">{(p) => <input {...p} type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
      </div>
      <EventList cid={cid} filter={filter} />
    </>
  );
}
