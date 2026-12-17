// Шапка: навігація і вибір користувача. Користувач читається з cookie — динамічна частина в Suspense.
import Link from "next/link";
import { Suspense } from "react";
import { logoutAction } from "../actions/auth-actions.ts";
import { cachedUsers } from "../lib/catalog-data.ts";
import { t } from "../lib/i18n.ts";
import { currentUser } from "../lib/session.ts";
import { LoginForm } from "./login-form.tsx";

const Account = async () => {
  // Спершу динамічне читання cookie: так статична оболонка не звертається до API під час збірки.
  // Збій API не зносить усю сторінку з шапкою: показуємо явну помилку замість вибору користувача.
  let user: Awaited<ReturnType<typeof currentUser>>;
  let users: Awaited<ReturnType<typeof cachedUsers>>;
  try {
    user = await currentUser();
    users = await cachedUsers();
  } catch {
    return <p role="alert">{t("problems.service-unavailable")}</p>;
  }
  return (
    <div className="account">
      <p>{user ? t("app.login.signedInAs", { name: user.name }) : t("app.login.guest")}</p>
      <LoginForm users={users} currentId={user?.id ?? null} />
      {user ? (
        <form action={logoutAction}>
          <button type="submit">{t("app.login.logout")}</button>
        </form>
      ) : null}
    </div>
  );
};

export const Header = () => (
  <header className="site-header">
    <p className="brand">{t("app.title")}</p>
    <nav aria-label={t("app.nav.main")}>
      <ul>
        <li><Link href="/">{t("app.nav.catalog")}</Link></li>
        <li><Link href="/me/bookings">{t("app.nav.myBookings")}</Link></li>
        <li><Link href="/notifications">{t("app.nav.notifications")}</Link></li>
        <li><Link href="/desk">{t("app.nav.desk")}</Link></li>
      </ul>
    </nav>
    <Suspense fallback={<p>{t("app.loading")}</p>}>
      <Account />
    </Suspense>
  </header>
);
