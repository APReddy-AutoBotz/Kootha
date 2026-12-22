import { Suspense, lazy } from "react";
import { CustomerReportPage, SampleReportPage } from "./CustomerReportPage";
import { LegalPage, isLegalPath } from "./LegalPage";
import { NotFoundPage } from "./NotFoundPage";
import { PublicWebsite } from "./PublicWebsite";
import { resolveProductName } from "@kootha/shared";

// The admin tools are a separate download, so customers on slow phones do not
// have to load them to read the website or a report.
const AdminLeadManagement = lazy(() => import("./admin").then((module) => ({ default: module.AdminLeadManagement })));

const productName = resolveProductName({
  productName: import.meta.env.VITE_PRODUCT_NAME
});

export function App() {
  const pathname = window.location.pathname;

  if (pathname.startsWith("/admin")) {
    return <Suspense fallback={<main className="page-shell"><p role="status">Loading...</p></main>}><AdminLeadManagement productName={productName} /></Suspense>;
  }

  if (isLegalPath(pathname)) {
    return <LegalPage pathname={pathname} />;
  }

  if (/^\/report\/?$/.test(pathname)) {
    return <CustomerReportPage productName={productName} />;
  }

  if (/^\/sample-report\/?$/.test(pathname)) {
    return <SampleReportPage productName={productName} />;
  }

  if (pathname !== "/") {
    return <NotFoundPage />;
  }

  return <PublicWebsite />;
}
