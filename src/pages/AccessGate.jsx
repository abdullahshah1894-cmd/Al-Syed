import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { AlertCircle, Eye, EyeOff, KeyRound, Lock, RefreshCw } from "lucide-react";
import { Button, Field, Input } from "../components/ui";

const AccessGate = () => {
  const { unlockAccess, accessError, retryAccessCheck } = useAuth();
  const [accessKey, setAccessKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      await unlockAccess(accessKey.trim());
    } catch (err) {
      setError(err?.message || "Invalid access key");
      setSubmitting(false);
    }
  };

  const activeError = error || accessError;

  return (
    <div className="min-h-screen bg-paper flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center mb-8">
          <div className="w-14 h-14 rounded-2xl bg-brand-600 text-white flex items-center justify-center shadow-card">
            <Lock size={24} />
          </div>
          <h1 className="mt-4 text-2xl font-bold">Al-Syed Mobiles & Electronics</h1>
          <p className="mt-1 text-sm text-muted">Authorized shop access required</p>
        </div>

        <div className="bg-surface border border-line rounded-2xl shadow-card p-6 sm:p-7">
          <h2 className="font-sans text-lg font-semibold">Enter Access Key</h2>
          <p className="mt-0.5 text-sm text-muted">Enter the shop access key to open the login screen.</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Field label="Access Key" htmlFor="shop-access-key">
              <div className="relative">
                <Input
                  id="shop-access-key"
                  type={showKey ? "text" : "password"}
                  required
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Enter shop access key"
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  className="h-11 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-sunken"
                  aria-label={showKey ? "Hide access key" : "Show access key"}
                >
                  {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </Field>

            {activeError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-khata-50 border border-khata-200 text-sm text-khata-700">
                <AlertCircle size={16} className="mt-0.5 shrink-0" />
                <span className="flex-1">{activeError}</span>
              </div>
            )}

            <Button type="submit" size="lg" icon={KeyRound} loading={submitting} className="w-full">
              {submitting ? "Verifying…" : "Unlock App"}
            </Button>

            {accessError && (
              <Button type="button" variant="outline" size="md" icon={RefreshCw} onClick={retryAccessCheck} className="w-full">
                Retry Connection
              </Button>
            )}
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-muted">Jinnah Plaza, Kohat</p>
      </div>
    </div>
  );
};

export default AccessGate;
