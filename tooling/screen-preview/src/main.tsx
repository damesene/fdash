import { createRoot } from "react-dom/client";
import { PreviewPage } from "./preview-page.tsx";
import { previews } from "./previews.ts";
import "@fdash-app/ui-kit/theme.css";

// A saved file loads the page again; what was chosen is in its address.
const container = document.getElementById("root");
if (container !== null) createRoot(container).render(<PreviewPage previews={previews} />);
