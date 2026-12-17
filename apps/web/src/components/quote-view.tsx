// Розбивка ціни по добах і застава.
import type { Quote } from "@rental/contracts";
import { formatCentiMinor, formatDate, formatMoney } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";

export const QuoteView = ({ quote }: { quote: Quote }) => (
  <section aria-label={t("model.quoteTitle")}>
    <p>{t("quote.days", { count: quote.dayCount, tier: t(`quote.tier.${quote.tier}`) })}</p>
    {quote.lines.map((line) => (
      <div key={line.modelId}>
        <h3>{t("quote.line", { name: line.modelName, quantity: line.quantity })}</h3>
        <ul>
          {line.days.map((d) => (
            <li key={d.date}>
              {`${t(d.weekend ? "quote.dayWeekend" : "quote.day", { date: formatDate(d.date) })}: ${formatCentiMinor(d.amountCentiMinor, quote.currency)}`}
            </li>
          ))}
        </ul>
      </div>
    ))}
    <p>{t("quote.subtotal", { price: formatCentiMinor(quote.subtotalCentiMinor, quote.currency) })}</p>
    {quote.discountPercent > 0 ? <p>{t("quote.discount", { percent: quote.discountPercent })}</p> : null}
    <p>
      <strong>{t("quote.total", { price: formatMoney(quote.totalMinor, quote.currency) })}</strong>
    </p>
    <p>{t("quote.deposit", { price: formatMoney(quote.depositMinor, quote.currency) })}</p>
  </section>
);
