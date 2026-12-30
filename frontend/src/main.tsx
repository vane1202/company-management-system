import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { ToastHost } from "./Toast";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./styles.css";
import "./theme.css";
import "./mobile-polish.css";
import "./fill-ui.css";
import "./login.css";
import { LoginPage, PublicInfo } from "./LoginPage";

const path = window.location.pathname.replace(/\/$/, "");
const page = path === "/privacy" || path === "/about"
  ? <PublicInfo privacy={path === "/privacy"} />
  : import.meta.env.MODE === "demo" && path === "/login"
    ? <LoginPage preview />
    : <App />;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {page}
    <ToastHost />
  </React.StrictMode>
);
