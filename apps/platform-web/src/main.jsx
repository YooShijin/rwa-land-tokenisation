import { createRoot } from "react-dom/client";
import "../../shared/styles.css";
import "./theme.css";
import { ToastProvider } from "../../shared/lib.jsx";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <ToastProvider>
    <App />
  </ToastProvider>
);
