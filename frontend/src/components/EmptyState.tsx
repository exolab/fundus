import { useT } from "../i18n-context";

export function EmptyState() {
  const t = useT();
  const steps = [1, 2, 3] as const;
  return (
    <section className="empty">
      <h1 className="empty-title">{t("empty.title")}</h1>
      <ol className="empty-steps">
        {steps.map((n) => (
          <li key={n} className="empty-step">
            <span className="empty-num" aria-hidden="true">
              {n}
            </span>
            <div>
              <h2>{t(`empty.step${n}.title`)}</h2>
              <p>{t(`empty.step${n}.body`)}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="empty-types">{t("sidebar.add.hint")}</p>
      <p className="empty-privacy">{t("empty.privacy")}</p>
    </section>
  );
}
