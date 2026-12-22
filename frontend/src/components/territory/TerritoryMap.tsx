// Mapa terenu: najpierw plik graficzny, potem link do mapy, a bez obu – tekst zastępczy.
import { useState, type ReactNode } from "react";

interface Props {
  number: string;
  mapImageUrl: string | null;
  mapUrl: string | null;
  empty: ReactNode;
}

export function TerritoryMap({ number, mapImageUrl, mapUrl, empty }: Props) {
  // Adres, którego nie udało się wczytać (np. plik właśnie usunięto) – wtedy link.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const title = `Mapa terenu ${number}`;
  if (mapImageUrl && mapImageUrl !== failedUrl) {
    return (
      <a href={mapImageUrl} target="_blank" rel="noreferrer" title="Otwórz w pełnym rozmiarze">
        <img className="map-image" src={mapImageUrl} alt={title} onError={() => setFailedUrl(mapImageUrl)} />
      </a>
    );
  }
  if (mapUrl) {
    return (
      <iframe
        className="map"
        title={title}
        src={mapUrl}
        loading="lazy"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-popups"
        allowFullScreen
      />
    );
  }
  return <>{empty}</>;
}
