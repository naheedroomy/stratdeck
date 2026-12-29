import { useState } from "react";
import type { SessionRole } from "../../../src/core/types.js";
import { api } from "../api.js";
import { Notice } from "./Notice.js";

export function Login({
  onLogin,
  expired,
}: {
  onLogin: (role: SessionRole) => void;
  expired: boolean;
}) {
  const [mode, setMode] = useState<SessionRole>("viewer");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isAdmin = mode === "admin";

  return (
    <main className="login">
      <section className="login-form">
        <h1>{isAdmin ? "Admin sign in" : "Team stratbook"}</h1>
        {expired && (
          <Notice>Session expired. Enter password to continue.</Notice>
        )}
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError("");
            try {
              const res = await api<{ authenticated: boolean; role?: SessionRole }>(
                "/session",
                {
                  method: "POST",
                  body: JSON.stringify({ password, mode }),
                },
              );
              setPassword("");
              onLogin(res.role ?? mode);
            } catch (err) {
              setError(
                err instanceof Error
                  ? err.message
                  : "Unable to sign in. Try again.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor="password">
            {isAdmin ? "Admin password" : "Enter password"}
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby={error ? "login-error" : undefined}
            autoFocus
          />
          {error && (
            <p id="login-error" role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Opening…" : isAdmin ? "Sign in as admin" : "Enter"}
          </button>
        </form>
        <div className="login-mode-switch">
          <button
            type="button"
            className="login-mode-btn"
            onClick={() => {
              setMode(isAdmin ? "viewer" : "admin");
              setPassword("");
              setError("");
            }}
          >
            {isAdmin ? "Back to team login" : "Admin login"}
          </button>
        </div>
      </section>
    </main>
  );
}
