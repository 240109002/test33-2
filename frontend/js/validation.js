(function () {
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
  const phonePattern = /^\+7 [67]\d{2} \d{3} \d{2} \d{2}$/;
  const namePattern = /^[\p{L}][\p{L}\s'’.-]*$/u;
  const iinPattern = /^\d{12}$/;
  const commonDomains = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "mail.ru", "yandex.ru", "proton.me"];

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;" }[char]));
  }

  function required(value, label) {
    return String(value ?? "").trim() ? "" : `${label.charAt(0).toUpperCase()}${label.slice(1)} is required`;
  }

  function email(value) {
    if (!value.trim()) return "Email is required";
    return emailPattern.test(value.trim()) ? "" : "Enter a valid email address";
  }

  function normalizeEmail(value) {
    return String(value || "").trim().toLowerCase();
  }

  function domainDistance(left, right) {
    const row = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let i = 1; i <= left.length; i += 1) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= right.length; j += 1) {
        const current = row[j];
        row[j] = left[i - 1] === right[j - 1]
          ? previous
          : Math.min(previous + 1, row[j - 1] + 1, current + 1);
        previous = current;
      }
    }
    return row[right.length];
  }

  function suggestEmailDomain(value) {
    const normalized = normalizeEmail(value);
    const at = normalized.lastIndexOf("@");
    if (at < 1) return "";
    const domain = normalized.slice(at + 1);
    if (!domain || commonDomains.includes(domain)) return "";
    const suggestion = commonDomains.find((candidate) => domainDistance(domain, candidate) <= 2);
    return suggestion ? `Did you mean ${suggestion}?` : "";
  }

  function phone(value) {
    if (!value.trim()) return "Phone number is required";
    return phonePattern.test(value.trim()) ? "" : "Enter a Kazakhstan number: +7 7XX XXX XX XX";
  }

  function password(value) {
    if (!value) return "Password is required";
    if (value.length < 8) return "Password must be at least 8 characters";
    if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return "Password must contain at least one letter and one number";
    return "";
  }

  // Same rules as the server (backend/lib/validators.js): YYMMDD, century digit 1-6, check digit.
  function iin(value) {
    const v = String(value || "").replace(/\s+/g, "");
    if (!v) return "IIN is required";
    if (!iinPattern.test(v)) return "IIN must consist of exactly 12 digits";
    const d = v.split("").map(Number);
    if (d[6] < 1 || d[6] > 6) return "IIN is not valid: the 7th digit must be from 1 to 6";
    const century = d[6] <= 2 ? 1800 : d[6] <= 4 ? 1900 : 2000;
    const y = century + Number(v.slice(0, 2)), m = Number(v.slice(2, 4)), day = Number(v.slice(4, 6));
    const date = new Date(Date.UTC(y, m - 1, day));
    if (m < 1 || m > 12 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== day) return "IIN is not valid: the first 6 digits must be your date of birth (YYMMDD)";
    if (date > new Date()) return "IIN is not valid: the date of birth is in the future";
    const sum = (w) => w.reduce((s, x, i) => s + x * d[i], 0) % 11;
    let c = sum([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    if (c === 10) c = sum([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
    if (c === 10 || c !== d[11]) return "IIN is not valid: please check the number on your ID card";
    return "";
  }

  function name(value, label, isRequired = true) {
    const v = String(value || "").trim().replace(/\s+/g, " ");
    if (!v) return isRequired ? `${label} is required` : "";
    if (v.length > 60) return `${label} must be at most 60 characters`;
    return namePattern.test(v) ? "" : `${label} may contain letters, spaces, apostrophes and hyphens only`;
  }

  function login(value) {
    const normalized = String(value || "").trim();
    if (!normalized) return "Enter your IIN or email";
    if (/^\d+$/.test(normalized)) return iinPattern.test(normalized) ? "" : "IIN must consist of 12 digits";
    if (normalized.includes("@")) return email(normalized);
    return "Enter a 12-digit IIN or a valid email address";
  }

  function formatPhone(value) {
    let digits = value.replace(/\D/g, "");
    // Drop the country code / trunk prefix only when it is really there,
    // so numbers that themselves start with 7 (700, 707, 747, 775, 777...) can be typed.
    if (value.trim().startsWith("+")) digits = digits.replace(/^7/, "");
    else if (digits.length === 11 && /^[78]/.test(digits)) digits = digits.slice(1);
    else if (digits === "8") digits = "";
    digits = digits.slice(0, 10);
    if (!digits) return value.trim().startsWith("+") ? (/\d/.test(value) ? "+7" : "+") : "";
    const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 8), digits.slice(8, 10)];
    return "+7 " + parts.filter(Boolean).join(" ");
  }

  function passwordStrength(value) {
    if (!value) return { label: "", level: "" };
    let score = 0;
    if (value.length >= 8) score += 1;
    if (value.length >= 12) score += 1;
    if (/[A-Za-z]/.test(value) && /\d/.test(value)) score += 1;
    if (/[^A-Za-z0-9]/.test(value)) score += 1;
    if (score <= 1) return { label: "Weak", level: "weak" };
    if (score <= 2) return { label: "Medium", level: "medium" };
    return { label: "Strong", level: "strong" };
  }

  function setupFormValidation(form, rules, options = {}) {
    const touched = new Set();
    const fields = {};
    const summary = form.querySelector("[data-error-summary]");

    Object.keys(rules).forEach((name) => {
      const input = form.elements[name];
      if (!input) return;
      const field = input.closest(".field") || input.parentElement;
      let message = field.querySelector(".field-message");
      if (!message) {
        message = document.createElement("div");
        message.className = "field-message";
        field.appendChild(message);
      }
      const messageId = `${input.id || form.id + "-" + name}-error`;
      message.id = messageId;
      message.setAttribute("aria-live", "polite");
      let check = field.querySelector(".field-check");
      if (!check) {
        check = document.createElement("span");
        check.className = "field-check";
        check.setAttribute("aria-hidden", "true");
        field.appendChild(check);
      }
      const describedBy = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
      describedBy.add(messageId);
      input.setAttribute("aria-describedby", Array.from(describedBy).join(" "));
      input.setAttribute("aria-invalid", "false");
      fields[name] = { input, field, message, check };

      input.addEventListener("blur", () => {
        touched.add(name);
        validateField(name);
      });
      input.addEventListener("input", () => {
        if (options.phoneField === name) input.value = formatPhone(input.value);
        if (options.passwordField === name && options.strengthTarget) {
          updateStrength(options.strengthTarget, passwordStrength(input.value));
        }
        if (touched.has(name)) validateField(name);
      });
    });

    function getValues() {
      return Object.fromEntries(Object.keys(fields).map((name) => [name, fields[name].input.value]));
    }

    function validateField(name) {
      const item = fields[name];
      if (!item) return "";
      const message = rules[name](item.input.value, getValues());
      item.input.setAttribute("aria-invalid", message ? "true" : "false");
      item.input.classList.toggle("is-invalid", Boolean(message));
      item.input.classList.toggle("is-valid", !message && Boolean(item.input.value));
      item.field.classList.toggle("has-error", Boolean(message));
      item.field.classList.toggle("has-success", !message && Boolean(item.input.value));
      item.message.textContent = message;
      item.message.hidden = !message;
      item.check.textContent = !message && item.input.value ? "OK" : "";
      return message;
    }

    function renderSummary(errors, focusFirst) {
      if (!summary) return;
      summary.hidden = errors.length === 0;
      summary.innerHTML = errors.length
        ? `<strong>Please fix ${errors.length} error${errors.length === 1 ? "" : "s"} below.</strong><ul>${errors.map((error) => `<li><a href="#${escapeHtml(error.id)}">${escapeHtml(error.message)}</a></li>`).join("")}</ul>`
        : "";
      if (focusFirst && errors[0]) fields[errors[0].name].input.focus();
    }

    function validateAll() {
      const errors = [];
      Object.keys(fields).forEach((name) => {
        touched.add(name);
        const message = validateField(name);
        if (message) errors.push({ name, id: fields[name].input.id, message });
      });
      renderSummary(errors, true);
      return errors.length === 0;
    }

    function setServerErrors(serverErrors) {
      const errors = [];
      Object.entries(serverErrors || {}).forEach(([name, message]) => {
        if (!fields[name]) return;
        touched.add(name);
        const item = fields[name];
        item.input.setAttribute("aria-invalid", "true");
        item.input.classList.add("is-invalid");
        item.input.classList.remove("is-valid");
        item.field.classList.add("has-error");
        item.field.classList.remove("has-success");
        item.message.textContent = message;
        item.message.hidden = false;
        item.check.textContent = "";
        errors.push({ name, id: item.input.id, message });
      });
      renderSummary(errors, false);
      if (errors[0]) fields[errors[0].name].input.focus();
    }

    return { validateAll, setServerErrors, validateField, fields };
  }

  function updateStrength(target, result) {
    const element = typeof target === "string" ? document.querySelector(target) : target;
    if (!element) return;
    element.textContent = result.label;
    element.className = `password-strength ${result.level}`;
    element.hidden = !result.label;
  }

  /* Show/hide password button on every password field */
  function addPasswordToggles() {
    const eye = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const eyeOff = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19C5 19 1 12 1 12a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    document.querySelectorAll('input[type="password"]').forEach((input) => {
      if (input.dataset.pwToggle) return;
      input.dataset.pwToggle = "1";
      const wrap = document.createElement("div");
      wrap.className = "pw-wrap";
      input.parentNode.insertBefore(wrap, input);
      wrap.appendChild(input);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "pw-toggle";
      button.setAttribute("aria-label", "Show password");
      button.setAttribute("aria-pressed", "false");
      button.innerHTML = eye;
      button.addEventListener("click", () => {
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        button.innerHTML = show ? eyeOff : eye;
        button.setAttribute("aria-label", show ? "Hide password" : "Show password");
        button.setAttribute("aria-pressed", String(show));
        input.focus();
      });
      wrap.appendChild(button);
      const field = input.closest(".field");
      if (field) field.classList.add("has-pw");
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addPasswordToggles);
  else addPasswordToggles();

  window.Validation = { setupFormValidation, required, email, phone, password, iin, name, login, formatPhone, passwordStrength, updateStrength, normalizeEmail, suggestEmailDomain };
})();