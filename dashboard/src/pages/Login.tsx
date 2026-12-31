import { useState, type FormEvent } from "react";
import { call, messageOf } from "../api";

export default function Login({ onSignIn }: { onSignIn: (token: string) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = String(new FormData(e.currentTarget).get("token")).trim();
    setBusy(true);
    try {
      await call("/api/reviews", token);
      onSignIn(token);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Sign in</h1>
      <p className="lead">This page is for the owner of this server. The token is the server's DASHBOARD_TOKEN setting.</p>
      <form className="login" onSubmit={submit}>
        <label htmlFor="token">Dashboard token</label>
        <input id="token" name="token" type="password" autoComplete="current-password" required />
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{busy ? "Checking…" : "Sign in"}</button>
      </form>
    </>
  );
}
