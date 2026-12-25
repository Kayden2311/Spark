import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { Drawer } from "../src/app/admin/_components/drawer";
import { ReasonDialog } from "../src/app/admin/_components/reason-dialog";
import { ConfirmDialog } from "../src/app/communities/_components/confirm-dialog";
import { ModerationDialog } from "../src/app/communities/_components/moderation-dialog";
import { ReportDialog } from "../src/app/communities/_components/report-dialog";
import { Modal } from "../src/app/w/_components/modal";

const never = () => new Promise<void>(() => undefined);
const reason = (title: string) => ({ title, description: "It is recorded.", confirmLabel: "Suspend", onConfirm: never });

/** Every modal of the app. Each one has to pass the whole contract below. */
const DIALOGS: Array<[string, (onClose: () => void) => ReactElement]> = [
  ["workspace modal", (onClose) => <Modal onClose={onClose} title="Edit"><input aria-label="Name" /><button type="button">Save</button></Modal>],
  ["staff reason dialog", (onClose) => <ReasonDialog onClose={onClose} request={reason("Suspend")} />],
  ["staff drawer", (onClose) => <Drawer onClose={onClose} open title="Campaign"><button type="button">Approve</button></Drawer>],
  ["community confirmation", (onClose) => <ConfirmDialog confirmLabel="Delete" message="Delete it?" onClose={onClose} onConfirm={never} />],
  ["community moderation", (onClose) => <ModerationDialog action="hide" id="1" kind="post" onClose={onClose} onDone={vi.fn()} />],
  ["community report", (onClose) => <ReportDialog id="1" kind="post" onClose={onClose} onReported={vi.fn()} />],
];

function Host({ dialog }: { dialog: (onClose: () => void) => ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">Opener</button>
      {open && dialog(() => setOpen(false))}
      <button type="button">Behind</button>
    </>
  );
}

async function openDialog(dialog: (onClose: () => void) => ReactElement) {
  render(<Host dialog={dialog} />);
  await userEvent.click(screen.getByRole("button", { name: "Opener" }));
  return screen.getByRole("dialog");
}

describe.each(DIALOGS)("%s", (_name, dialog) => {
  it("takes focus when it opens and gives it back to the opener when Escape closes it", async () => {
    const panel = await openDialog(dialog);
    expect(panel.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Opener" })).toHaveFocus();
  });

  it("keeps Tab inside, all the way round in both directions", async () => {
    const panel = await openDialog(dialog);
    for (const shift of [false, true]) {
      for (let step = 0; step < 12; step += 1) {
        await userEvent.tab({ shift });
        expect(panel.contains(document.activeElement)).toBe(true);
      }
    }
  });

  it("pulls Tab back in and still closes on Escape after its focused button was disabled", async () => {
    const panel = await openDialog(dialog);
    // Browsers drop focus to the page when the focused control is disabled, for example while a request runs.
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    await userEvent.tab();
    expect(panel.contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("holds the page behind it still while it is open", async () => {
    await openDialog(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    await userEvent.keyboard("{Escape}");
    expect(document.body.style.overflow).toBe("");
  });
});

describe("a dialog opened on top of another", () => {
  function Stacked() {
    const [drawer, setDrawer] = useState(true);
    const [asking, setAsking] = useState(false);
    return (
      <>
        <Drawer onClose={() => setDrawer(false)} open={drawer} title="Campaign"><button onClick={() => setAsking(true)} type="button">Reject</button></Drawer>
        <ReasonDialog onClose={() => setAsking(false)} request={asking ? reason("Reject campaign") : null} />
      </>
    );
  }

  it("is the only one that answers Escape and Tab", async () => {
    render(<Stacked />);
    const reject = screen.getByRole("button", { name: "Reject" });
    await userEvent.click(reject);
    const top = screen.getByRole("dialog", { name: "Reject campaign" });
    await userEvent.tab();
    expect(top.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Reject campaign" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Campaign" })).toBeInTheDocument();
    expect(reject).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });
});
