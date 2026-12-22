// Testy komponentów UI (React Testing Library): potwierdzenie z powodem, pola, CSV, błędy API.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { ApiError } from "../../utils/api";
import { ConfirmDialog, ErrorAlert, Field, toCsv } from "./ui";

// jsdom nie implementuje <dialog>.showModal()
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute("open");
};

describe("ConfirmDialog", () => {
  it("wymaga powodu (min. 3 znaki) przed cofnięciem", () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog open title="Cofnąć?" message="x" askReason onConfirm={onConfirm} onClose={() => {}} confirmLabel="Cofnij" />);
    const button = screen.getByRole("button", { name: "Cofnij", hidden: true });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Powód"), { target: { value: "pomyłka" } });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledWith("pomyłka");
  });
});

describe("Field", () => {
  it("łączy etykietę z polem i pokazuje błąd z aria-invalid", () => {
    render(<Field label="Numer" error="Wymagane">{(p) => <input {...p} />}</Field>);
    const input = screen.getByLabelText("Numer");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Wymagane")).toBeInTheDocument();
  });
});

describe("ErrorAlert", () => {
  it("pokazuje komunikat problem+json i zdarzenia blokujące cofnięcie", () => {
    const err = new ApiError(409, {
      type: "x",
      title: "Nie można cofnąć zwrotu",
      status: 409,
      code: "REVERT_BLOCKED",
      blockingEvents: [{ id: 42, type: "TERRITORY_ASSIGNED", occurredAt: "2026-12-01T10:00:00Z" }],
    });
    render(
      <MemoryRouter>
        <ErrorAlert error={err} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Nie można cofnąć zwrotu");
    expect(screen.getByRole("alert")).toHaveTextContent("#42");
  });
});

describe("toCsv", () => {
  it("chroni przed formułami i escapuje separatory", () => {
    const csv = toCsv([["=1+1", 'a;"b"', null]]);
    expect(csv).toBe("\uFEFF'=1+1;\"a;\"\"b\"\"\";");
  });
});
