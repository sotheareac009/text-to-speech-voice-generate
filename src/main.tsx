import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Boundary from "./Boundary";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </React.StrictMode>,
);
