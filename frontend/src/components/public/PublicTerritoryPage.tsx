// F34: publiczny podgląd terenu – nowy adres z tokenem i stary /public/terrain/:zbór/:numer.
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { PublicTerritoryDto } from "@fm/shared";
import { api } from "../../utils/api";
import { ErrorAlert, Spinner } from "../common/ui";

export function PublicTerritoryPage() {
  const { token, congregationName, terrainIndex } = useParams();
  const path = token
    ? `/public/territories/${encodeURIComponent(token)}`
    : `/public/legacy/${encodeURIComponent(congregationName ?? "")}/${encodeURIComponent(terrainIndex ?? "")}`;
  const q = useQuery({ queryKey: ["public", path], queryFn: () => api.get<PublicTerritoryDto>(path), retry: false });
  if (q.isPending) return <Spinner />;
  return (
    <div className="public-page">
      {q.error ? (
        <>
          <h1>Teren niedostępny</h1>
          <ErrorAlert error={q.error} />
        </>
      ) : (
        <>
          <p className="muted">Teren</p>
          <h1 style={{ fontSize: "2.2rem" }}>{q.data!.number}</h1>
          <p className="muted" style={{ marginTop: 16 }}>
            Miejscowość
          </p>
          {q.data!.localities.map((l) => (
            <div key={l} style={{ fontSize: "1.15rem" }}>
              {l}
            </div>
          ))}
          <p className="muted" style={{ marginTop: 16 }}>
            Mapa
          </p>
          {q.data!.mapUrl ? (
            <iframe
              className="map"
              title={`Mapa terenu ${q.data!.number}`}
              src={q.data!.mapUrl}
              loading="lazy"
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-popups"
              allowFullScreen
            />
          ) : (
            <p>brak</p>
          )}
        </>
      )}
    </div>
  );
}
