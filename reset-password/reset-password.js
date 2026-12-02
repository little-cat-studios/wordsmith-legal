(function () {
  "use strict";

  var cfg = window.WORDSMITH_RESET || {};
  var specialChars = cfg.specialChars || "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~";
  var minLength = cfg.minLength || 8;
  var maxLength = cfg.maxLength || 128;

  var loadingPanel = document.getElementById("loadingPanel");
  var errorPanel = document.getElementById("errorPanel");
  var formPanel = document.getElementById("formPanel");
  var successPanel = document.getElementById("successPanel");
  var errorCopy = document.getElementById("errorCopy");
  var formStatus = document.getElementById("formStatus");
  var submitBtn = document.getElementById("submitBtn");
  var resetForm = document.getElementById("resetForm");

  function show(panel) {
    loadingPanel.classList.add("hidden");
    errorPanel.classList.add("hidden");
    formPanel.classList.add("hidden");
    successPanel.classList.add("hidden");
    panel.classList.remove("hidden");
  }

  function showError(message) {
    errorCopy.textContent = message || "This password reset link is invalid or has expired.";
    show(errorPanel);
  }

  function setFormStatus(message, kind) {
    formStatus.textContent = message || "";
    formStatus.className = "status" + (kind ? " " + kind : "");
  }

  function validatePassword(password, confirm) {
    if (!password || password.length < minLength) {
      return "Password must be at least 8 characters.";
    }
    if (password.length > maxLength) {
      return "Password must be at most 128 characters.";
    }
    if (!/[A-Z]/.test(password)) {
      return "Password must include at least one uppercase letter.";
    }
    if (!/[a-z]/.test(password)) {
      return "Password must include at least one lowercase letter.";
    }
    if (!/\d/.test(password)) {
      return "Password must include at least one number.";
    }
    var hasSpecial = false;
    for (var i = 0; i < password.length; i++) {
      if (specialChars.indexOf(password.charAt(i)) >= 0) {
        hasSpecial = true;
        break;
      }
    }
    if (!hasSpecial) {
      return "Password must include at least one special character.";
    }
    if (password !== confirm) {
      return "Passwords do not match.";
    }
    return null;
  }

  function parseHashParams(hashString) {
    var raw = hashString ? hashString.replace(/^#/, "") : "";
    var params = new URLSearchParams(raw);
    return {
      hasAny: raw.length > 0,
      accessToken: params.get("access_token"),
      refreshToken: params.get("refresh_token"),
      type: params.get("type"),
      error: params.get("error"),
      errorCode: params.get("error_code"),
      errorDescription: params.get("error_description")
    };
  }

  function parseQueryParams(searchString) {
    var params = new URLSearchParams(searchString || "");
    return {
      code: params.get("code"),
      type: params.get("type"),
      error: params.get("error"),
      errorCode: params.get("error_code"),
      errorDescription: params.get("error_description")
    };
  }

  function formatSafeAuthError(err, fallbackMessage) {
    var fallback = fallbackMessage || "This password reset link is invalid or has expired.";
    if (!err) {
      return fallback;
    }

    var raw = typeof err === "string" ? err : err.message || "";
    var lower = raw.toLowerCase();

    if (
      lower.indexOf("expired") >= 0 ||
      lower.indexOf("invalid") >= 0 ||
      lower.indexOf("jwt") >= 0 ||
      lower.indexOf("token") >= 0 ||
      lower.indexOf("session") >= 0 ||
      lower.indexOf("already") >= 0 ||
      lower.indexOf("otp") >= 0
    ) {
      return fallback;
    }

    if (lower.indexOf("same password") >= 0 || lower.indexOf("different from the old") >= 0) {
      return "Your new password must be different from your current password.";
    }

    if (lower.indexOf("weak") >= 0 || lower.indexOf("password") >= 0) {
      return "Password does not meet Wordsmith's password requirements.";
    }

    if (lower.indexOf("rate") >= 0 || lower.indexOf("too many") >= 0) {
      return "Too many attempts. Please wait a moment and try again.";
    }

    return fallback;
  }

  function clearSensitiveUrlState() {
    if (window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  function bindPasswordToggles() {
    document.querySelectorAll(".toggle").forEach(function (button) {
      button.addEventListener("click", function () {
        var input = document.getElementById(button.getAttribute("data-target"));
        if (!input) {
          return;
        }
        var showing = input.type === "text";
        input.type = showing ? "password" : "text";
        button.textContent = showing ? "Show" : "Hide";
        button.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      });
    });
  }

  function bindResetForm(client) {
    var submitting = false;

    resetForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (submitting || submitBtn.disabled) {
        return;
      }

      var password = document.getElementById("password").value;
      var confirm = document.getElementById("confirm").value;
      var validationError = validatePassword(password, confirm);
      if (validationError) {
        setFormStatus(validationError, "error");
        return;
      }

      submitting = true;
      submitBtn.disabled = true;
      setFormStatus("Updating password…", "info");

      try {
        var update = await client.auth.updateUser({ password: password });
        if (update && update.error) {
          throw update.error;
        }

        try {
          await client.auth.signOut();
        } catch (_) {
          // Password is already updated; sign-out cleanup failure is non-fatal.
        }

        show(successPanel);
      } catch (updateError) {
        setFormStatus(
          formatSafeAuthError(
            updateError,
            "Could not update your password. Your reset link may have expired — request a new one from Wordsmith."
          ),
          "error"
        );
        submitting = false;
        submitBtn.disabled = false;
      }
    });
  }

  async function boot() {
    bindPasswordToggles();

    if (!window.supabase || typeof window.supabase.createClient !== "function" || !cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      showError("Password reset is temporarily unavailable. Please try again later.");
      return;
    }

    var hash = parseHashParams(window.location.hash);
    var query = parseQueryParams(window.location.search);

    if (hash.error || query.error) {
      clearSensitiveUrlState();
      showError("This password reset link is invalid or has expired.");
      return;
    }

    var hasHashRecoveryAttempt = Boolean(hash.accessToken || hash.refreshToken || hash.type);
    var hasPkceCode = Boolean(query.code);

    if (!hasHashRecoveryAttempt && !hasPkceCode) {
      showError(
        "Open this page from the newest Wordsmith password reset email. Direct visits cannot reset a password."
      );
      return;
    }

    // Disable automatic URL detection so GoTrueClient._initialize() does not race
    // with our explicit recovery session establishment.
    var client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        detectSessionInUrl: false,
        persistSession: false,
        autoRefreshToken: false
      }
    });

    try {
      if (hasHashRecoveryAttempt) {
        if (hash.type !== "recovery") {
          clearSensitiveUrlState();
          showError("This link is not a valid password reset link.");
          return;
        }

        if (!hash.accessToken || !hash.refreshToken) {
          clearSensitiveUrlState();
          showError("This password reset link is incomplete or corrupted. Request a new reset email from Wordsmith.");
          return;
        }

        var setResult = await client.auth.setSession({
          access_token: hash.accessToken,
          refresh_token: hash.refreshToken
        });
        if (!setResult || setResult.error || !setResult.data || !setResult.data.session) {
          throw (setResult && setResult.error) || new Error("Recovery session could not be established.");
        }
      } else if (hasPkceCode) {
        if (query.type && query.type !== "recovery") {
          clearSensitiveUrlState();
          showError("This link is not a valid password reset link.");
          return;
        }

        var exchange = await client.auth.exchangeCodeForSession(query.code);
        if (!exchange || exchange.error || !exchange.data || !exchange.data.session) {
          throw (exchange && exchange.error) || new Error("Recovery session could not be established.");
        }
      }

      var sessionResult = await client.auth.getSession();
      if (!sessionResult || sessionResult.error || !sessionResult.data || !sessionResult.data.session) {
        throw (sessionResult && sessionResult.error) || new Error("Recovery session missing.");
      }

      // Remove sensitive tokens/code from the address bar only after session is established.
      clearSensitiveUrlState();
      bindResetForm(client);
      show(formPanel);
    } catch (bootError) {
      clearSensitiveUrlState();
      showError(
        formatSafeAuthError(
          bootError,
          "This password reset link is invalid, already used, or has expired."
        )
      );
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
