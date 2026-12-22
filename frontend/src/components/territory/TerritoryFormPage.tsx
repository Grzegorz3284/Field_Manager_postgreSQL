// Formularz terenu (tworzenie i edycja) z walidacją Zod i podglądem mapy.
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CATEGORY_LABELS,
  TERRITORY_CATEGORIES,
  categoryFromNumber,
  mapImageBaseName,
  normalizeMapUrl,
  parseCoords,
  splitList,
  territoryCreateSchema,
  type CongregationDto,
  type TerritoryCategory,
  type TerritoryDetail,
} from "@fm/shared";
import { api, ApiError } from "../../utils/api";
import { useCid } from "../../hooks/useSession";
import { Button, ErrorAlert, Field, PageHeader, Spinner, useToast } from "../common/ui";

interface FormState {
  number: string;
  category: TerritoryCategory;
  localities: string;
  description: string;
  todoNote: string;
  mapUrl: string;
  coords: string;
}

const empty: FormState = { number: "", category: "CITY", localities: "", description: "", todoNote: "", mapUrl: "", coords: "" };

export function TerritoryFormPage() {
  const cid = useCid();
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState<FormState>(empty);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const existing = useQuery({
    queryKey: ["territory", cid, id],
    queryFn: () => api.get<TerritoryDetail>(`/congregations/${cid}/territories/${id}`),
    enabled: editing,
  });
  const congregation = useQuery({
    queryKey: ["congregation", cid],
    queryFn: () => api.get<CongregationDto>(`/congregations/${cid}`),
  });
  useEffect(() => {
    const t = existing.data;
    if (!t) return;
    setForm({
      number: t.number,
      category: t.category,
      localities: t.localities.join("; "),
      description: t.description ?? "",
      todoNote: t.todoNote ?? "",
      mapUrl: t.mapUrl ?? "",
      coords: t.latitude != null ? `${t.latitude}, ${t.longitude}` : "",
    });
    setCategoryTouched(true);
  }, [existing.data]);

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editing
        ? api.patch<{ id: string }>(`/congregations/${cid}/territories/${id}`, { ...body, version: existing.data!.version })
        : api.post<{ id: string }>(`/congregations/${cid}/territories`, body),
    onSuccess: (res) => {
      void qc.invalidateQueries();
      toast({ kind: "info", message: editing ? "Zapisano zmiany." : "Dodano teren." });
      navigate(`/c/${cid}/territories/${res?.id ?? id}`);
    },
    onError: (e) => e instanceof ApiError && setErrors(e.fieldErrors()),
  });

  if (editing && existing.isPending) return <Spinner />;

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const value = e.target.value;
    setForm((f) => {
      const next = { ...f, [k]: value };
      if (k === "number" && !categoryTouched) next.category = categoryFromNumber(value);
      return next;
    });
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const coords = form.coords.trim() ? parseCoords(form.coords) : null;
    const errs: Record<string, string> = {};
    if (form.coords.trim() && !coords) errs.coords = "Format: szerokość, długość – np. 50.0614, 19.9366";
    const mapUrl = form.mapUrl.trim() ? normalizeMapUrl(form.mapUrl) : null;
    if (form.mapUrl.trim() && !mapUrl) errs.mapUrl = "Wklej adres https (lub kod <iframe>) z Google Maps, OpenStreetMap albo Mapy.cz";
    const body = {
      number: form.number.trim(),
      category: form.category,
      localities: splitList(form.localities),
      description: form.description,
      todoNote: form.todoNote,
      mapUrl: mapUrl ?? "",
      latitude: coords?.lat ?? null,
      longitude: coords?.lon ?? null,
    };
    const parsed = territoryCreateSchema.safeParse(body);
    if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    save.mutate(body);
  }

  const previewUrl = normalizeMapUrl(form.mapUrl);
  const imagePath = `mapy/${congregation.data?.name ?? "<nazwa zboru>"}/${mapImageBaseName(form.number.trim()) || "<numer>"}.jpg`;
  return (
    <>
      <PageHeader
        title={editing ? `Edycja terenu ${existing.data?.number ?? ""}` : "Nowy teren"}
        crumbs={[{ to: `/c/${cid}/territories`, label: "Tereny" }]}
      />
      <form className="form panel" onSubmit={submit} noValidate>
        <ErrorAlert error={save.error} />
        <div className="form-row">
          <Field label="Numer" error={errors.number}>
            {(p) => <input {...p} className="input" value={form.number} onChange={set("number")} required />}
          </Field>
          <Field label="Kategoria" hint="Podpowiadana z numeru (do 299 miasto, 300–499 wioska, od 500 handlowy)">
            {(p) => (
              <select
                {...p}
                className="select"
                value={form.category}
                onChange={(e) => {
                  setCategoryTouched(true);
                  set("category")(e);
                }}
              >
                {TERRITORY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Miejscowości / ulice" hint="Kilka pozycji oddziel średnikiem ;" error={errors.localities}>
          {(p) => <input {...p} className="input" value={form.localities} onChange={set("localities")} />}
        </Field>
        <Field label="Opis" error={errors.description}>
          {(p) => <textarea {...p} className="textarea" value={form.description} onChange={set("description")} />}
        </Field>
        <Field label="Do modyfikacji (TODO)" error={errors.todoNote}>
          {(p) => <textarea {...p} className="textarea" value={form.todoNote} onChange={set("todoNote")} />}
        </Field>
        <Field label="Link do mapy" hint={`Adres https lub wklejony kod <iframe>. Używany, gdy teren nie ma pliku mapy – wgrasz go na stronie terenu albo jako ${imagePath}`} error={errors.mapUrl}>
          {(p) => <input {...p} className="input" value={form.mapUrl} onChange={set("mapUrl")} />}
        </Field>
        {previewUrl ? <iframe className="map" title="Podgląd mapy" src={previewUrl} sandbox="allow-scripts allow-same-origin" /> : null}
        <Field label="Współrzędne (do liczenia odległości)" hint="szerokość, długość" error={errors.coords ?? errors.latitude}>
          {(p) => <input {...p} className="input" value={form.coords} onChange={set("coords")} placeholder="50.0614, 19.9366" />}
        </Field>
        <div className="actions">
          <Button type="submit" variant="primary" busy={save.isPending}>
            Zapisz
          </Button>
          <Button onClick={() => navigate(-1)}>Anuluj</Button>
        </div>
      </form>
    </>
  );
}
