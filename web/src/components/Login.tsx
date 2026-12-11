import { useState } from "react";
import { api } from "../api.js";
import { Notice } from "./Notice.js";

export function Login({
  onLogin,
  expired,
}: {
  onLogin: () => void;
  expired: boolean;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <main className="login">
      <section className="login-form">
        <h1>Team stratbook</h1>
        {expired && (
          <Notice>Session expired. Enter password to continue.</Notice>
        )}
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError("");
            try {
              await api("/session", {
                method: "POST",
                body: JSON.stringify({ password }),
              });
              setPassword("");
              onLogin();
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
          <label htmlFor="password">Enter password</label>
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
            {busy ? "Opening…" : "Enter"}
          </button>
        </form>
      </section>
    </main>
  );
}
