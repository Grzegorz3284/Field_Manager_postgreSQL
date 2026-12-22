// Wgranie, podmiana i usunięcie pliku graficznego mapy.
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MAP_IMAGE_MAX_MB, type TerritoryDetail } from "@fm/shared";
import { api } from "../../utils/api";
import { Button, ConfirmDialog, ErrorAlert, useToast } from "../common/ui";

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export function MapImageActions({ cid, territory }: { cid: string; territory: Pick<TerritoryDetail, "id" | "number" | "mapImageUrl" | "mapUrl"> }) {
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const path = `/congregations/${cid}/territories/${territory.id}/map`;
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!TYPES.includes(file.type)) throw new Error("Wybierz plik JPG, PNG, WEBP albo GIF");
      if (file.size > MAP_IMAGE_MAX_MB * 1024 * 1024) throw new Error(`Plik jest za duży – najwyżej ${MAP_IMAGE_MAX_MB} MB`);
      await api.upload(path, file);
    },
    onSuccess: () => {
      toast({ kind: "info", message: "Mapa zapisana." });
      void qc.invalidateQueries();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(path),
    onSuccess: () => {
      setConfirmRemove(false);
      toast({ kind: "info", message: "Plik mapy usunięty." });
      void qc.invalidateQueries();
    },
  });
  return (
    <div style={{ marginTop: 12 }}>
      <input
        ref={input}
        type="file"
        accept={TYPES.join(",")}
        aria-label="Plik mapy"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // ten sam plik można wybrać ponownie
          if (file) upload.mutate(file);
        }}
      />
      <div className="actions">
        <Button busy={upload.isPending} onClick={() => input.current?.click()}>
          {territory.mapImageUrl ? "Podmień plik mapy" : "Wgraj plik mapy"}
        </Button>
        {territory.mapImageUrl ? (
          <Button variant="ghost" disabled={upload.isPending} onClick={() => setConfirmRemove(true)}>
            Usuń plik mapy
          </Button>
        ) : null}
      </div>
      <p className="muted small">JPG, PNG, WEBP lub GIF, do {MAP_IMAGE_MAX_MB} MB.</p>
      <ErrorAlert error={upload.error} />
      <ConfirmDialog
        open={confirmRemove}
        title={`Usunąć plik mapy terenu ${territory.number}?`}
        message={territory.mapUrl ? "Zamiast pliku będzie pokazywany link do mapy." : "Teren nie będzie miał mapy."}
        confirmLabel="Usuń"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
