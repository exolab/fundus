import { useMemo, useState } from "react";
import { useT } from "../i18n-context";
import type { FolderNode } from "../lib/folders";
import { currentPlace, moveDestination, pickerFolders, type DragItem } from "../lib/moves";
import { Dialog } from "./Dialog";
import { KindIcon } from "./KindIcon";

interface Props {
  item: DragItem;
  tree: FolderNode;
  onMove: (item: DragItem, destination: string) => Promise<void>;
  onClose: () => void;
}

/** Pick a destination folder (or the top level), optionally creating a new folder there. */
export function MoveDialog({ item, tree, onMove, onClose }: Props) {
  const t = useT();
  const here = currentPlace(item);
  const folders = useMemo(() => pickerFolders(tree, item), [tree, item]);
  const options = [{ path: "", name: t("move.top"), depth: 0 }, ...folders];
  const [selected, setSelected] = useState(() => options.find((o) => o.path !== here)?.path ?? "");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const destination = moveDestination(selected, newName);
  const invalid = destination === null;
  const nothingToDo = destination === here;

  const submit = async () => {
    if (destination == null || nothingToDo) return;
    setBusy(true);
    try {
      await onMove(item, destination);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={t("move.title", { name: item.name })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || invalid || nothingToDo} onClick={submit}>
            {t("move.submit")}
          </button>
        </>
      }
    >
      <fieldset className="move-list">
        <legend className="field-label">{t("move.to")}</legend>
        {options.map((o) => {
          const isHere = o.path === here;
          return (
            <label
              key={o.path || "(top)"}
              className={`move-option${selected === o.path ? " is-selected" : ""}${isHere ? " is-here" : ""}`}
              style={{ paddingLeft: `${0.6 + (o.path === "" ? 0 : o.depth + 1) * 1}rem` }}
            >
              <input
                type="radio"
                name="move-destination"
                value={o.path}
                checked={selected === o.path}
                onChange={() => setSelected(o.path)}
              />
              <KindIcon kind="folder" />
              <span className="move-name">{o.name}</span>
              {isHere && <span className="move-here">{t("move.current")}</span>}
            </label>
          );
        })}
      </fieldset>
      <label className="field-label" htmlFor="move-new-folder">
        {t("move.newFolder")}
      </label>
      <input
        id="move-new-folder"
        className="text-input"
        type="text"
        autoComplete="off"
        placeholder={t("move.newFolder.placeholder")}
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
        }}
      />
      {invalid ? <p className="msg is-error">{t("folder.name.invalid")}</p> : <p className="muted">{t("move.newFolder.hint")}</p>}
    </Dialog>
  );
}
