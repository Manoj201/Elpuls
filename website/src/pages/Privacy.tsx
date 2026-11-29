import { useTranslation } from "react-i18next";
import styles from "./Privacy.module.css";

/**
 * Privacy policy (GDPR Art. 13). Text lives in src/i18n/locales/{en,sv}.json
 * under "privacy". Rewritten 2026-11-29 after a compliance review: legal
 * basis per purpose, AI use, real retention periods (incl. backups, logs and
 * automatic deletion of unused accounts), transfer safeguards per provider.
 * Keep it in step with the code: functions/src/deleteAccount.ts (deletion,
 * retention), sendPriceNotifications.ts (dead push tokens).
 */

type Row = string[];
type Item = { label: string; body: string };

function Table({ headers, rows }: { headers: string[]; rows: Row[] }) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]}>
              {row.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LabeledList({ items }: { items: Item[] }) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.label}>
          <strong>{item.label}</strong> {item.body}
        </li>
      ))}
    </ul>
  );
}

export function Privacy() {
  const { t } = useTranslation();
  const arr = <T,>(key: string) => t(key, { returnObjects: true }) as T;

  return (
    <div className={styles.wrap}>
      <div className={`container ${styles.prose}`}>
        <h1>{t("privacy.title")}</h1>
        <span className={styles.updated}>{t("privacy.updated")}</span>

        <h2>{t("privacy.overview.heading")}</h2>
        <p>{t("privacy.overview.p1")}</p>
        <p>{t("privacy.overview.p2")}</p>

        <h2>{t("privacy.controller.heading")}</h2>
        <p>{t("privacy.controller.body", { name: "Manoj Gamachchige" })}</p>

        <h2>{t("privacy.dataWeCollect.heading")}</h2>
        <Table headers={arr<string[]>("privacy.dataWeCollect.tableHeaders")} rows={arr<Row[]>("privacy.dataWeCollect.rows")} />
        <p>{t("privacy.dataWeCollect.note")}</p>

        <h2>{t("privacy.onDevice.heading")}</h2>
        <p>{t("privacy.onDevice.body")}</p>

        <h2>{t("privacy.legalBasis.heading")}</h2>
        <Table headers={arr<string[]>("privacy.legalBasis.tableHeaders")} rows={arr<Row[]>("privacy.legalBasis.rows")} />
        <p>{t("privacy.legalBasis.note")}</p>

        <h2>{t("privacy.ai.heading")}</h2>
        <ul>
          {arr<string[]>("privacy.ai.items").map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p>{t("privacy.ai.note")}</p>

        <h2>{t("privacy.thirdParties.heading")}</h2>
        <Table headers={arr<string[]>("privacy.thirdParties.tableHeaders")} rows={arr<Row[]>("privacy.thirdParties.rows")} />
        <p>{t("privacy.thirdParties.note")}</p>

        <h2>{t("privacy.transfers.heading")}</h2>
        <p>{t("privacy.transfers.body")}</p>

        <h2>{t("privacy.retention.heading")}</h2>
        <LabeledList items={arr<Item[]>("privacy.retention.items")} />

        <h2>{t("privacy.rights.heading")}</h2>
        <p>{t("privacy.rights.intro")}</p>
        <LabeledList items={arr<Item[]>("privacy.rights.items")} />
        <p>{t("privacy.rights.note")}</p>

        <h2>{t("privacy.security.heading")}</h2>
        <p>{t("privacy.security.body")}</p>

        <h2>{t("privacy.children.heading")}</h2>
        <p>{t("privacy.children.body")}</p>

        <h2>{t("privacy.changes.heading")}</h2>
        <p>{t("privacy.changes.body")}</p>

        <h2>{t("privacy.contact.heading")}</h2>
        <p>{t("privacy.contact.body")}</p>
      </div>
    </div>
  );
}
