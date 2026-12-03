(() => {
  "use strict";
  const capacityInGb = value => {
    const match = /^(\d+(?:[.,]\d+)?)\s*(MB|GB|TB)?$/i.exec(String(value ?? "").trim());
    return match ? Number(match[1].replace(",", ".")) * ({ MB: 1 / 1024, GB: 1, TB: 1024 }[String(match[2] || "GB").toUpperCase()] || 0) : 0;
  };
  const variantPart = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
  const variantIdentity = item => {
    let brand = variantPart(item.brand);
    let model = variantPart(item.model);
    if ((!brand && /^moto\s/.test(model)) || brand === "moto") brand = "motorola";
    if (brand && model.startsWith(`${brand} `)) model = model.slice(brand.length + 1);
    if (brand === "samsung" && model.startsWith("galaxy ")) model = model.slice(7);
    if (brand === "motorola") {
      const moto = /^(?:moto\s*)?(?:g\s*)?(\d{1,3})(?:\s*4g)?$/.exec(model);
      if (moto) model = `g${moto[1]}`;
    }
    const memory = value => capacityInGb(value) || variantPart(value);
    return [brand, model, variantPart(item.deviceType || "Celular"), memory(item.storage), memory(item.ram)];
  };
  const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/([a-z])(\d)/g, "$1 $2").replace(/(\d)([a-z])/g, "$1 $2").replace(/[^a-z0-9]+/g, " ").trim();
  const aliases = { ifone: "iphone", aifone: "iphone", sansung: "samsung", xiomi: "xiaomi" };
  const queryWords = value => normalize(value).slice(0, 160).split(/\s+/).filter(Boolean).slice(0, 12).map(word => aliases[word] || word);
  const closeWord = (a, b) => {
    if (a === b) return true;
    if (/\d/.test(a) || /\d/.test(b)) return false;
    if (a.length >= 2 && b.startsWith(a)) return true;
    if (a.length < 4) return false;
    const limit = a.length >= 8 ? 2 : 1;
    if (Math.abs(a.length - b.length) > limit || b.length > 40) return false;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index), older;
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
        if (older && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
      }
      if (Math.min(...row) > limit) return false;
      older = previous; previous = row;
    }
    return previous[b.length] <= limit;
  };
  const searchMatches = (value, words) => {
    if (!words.length) return true;
    const tokens = normalize(value).split(/\s+/);
    return words.every(word => tokens.some(token => closeWord(word, token)));
  };
  const effectivePricing = (item, now = Date.now()) => {
    if (Array.isArray(item.acceptedPaymentMethods) && Array.isArray(item.cashDiscountMethods)) {
      const methods = item.cashDiscountMethods.filter(method => ["Pix", "Dinheiro"].includes(method) && item.acceptedPaymentMethods.includes(method));
      item = { ...item, cashDiscountMethods: methods, cashDiscountBasisPoints: methods.length ? item.cashDiscountBasisPoints : 0, cashDiscountAmountCents: methods.length ? item.cashDiscountAmountCents : 0,
        ...(!methods.length ? { cashPriceCents: Number(item.discountPriceCents || item.priceCents) } : {}) };
    }
    if (!Array.isArray(item.promotionPaymentMethods) && !item.promotionStartsAt && !item.promotionEndsAt && item.cashDiscountMode !== "fixed") return item;
    const discount = Number(item.promotionPriceCents ?? item.discountPriceCents);
    const start = item.promotionStartsAt ? Date.parse(item.promotionStartsAt) : -Infinity;
    const end = item.promotionEndsAt ? Date.parse(item.promotionEndsAt) : Infinity;
    const active = discount > 0 && discount < Number(item.priceCents) && now >= start && now < end;
    const regularPrice = Number(item.priceCents);
    const methodPrices = Array.isArray(item.promotionPaymentMethods) ? window.AssistenciaShowcaseCashDiscount.showcaseMethodPrices(item, regularPrice, active ? discount : null, item.purchaseKind === "Novo" && item.payJoyEnabled !== false && item.availability !== "unavailable") : null;
    const base = methodPrices ? (methodPrices.find(option => option.method === "Cartão de crédito")?.priceCents ?? regularPrice) : active ? discount : regularPrice;
    const terms = (item.interestInstallments || (item.interestInstallment ? [item.interestInstallment] : [])).map(term => {
      const totalCents = Math.round(base * (1 + Number(term.rateBasisPoints || 0) / 10000));
      return { ...term, totalCents, installmentCents: Math.ceil(totalCents / term.installments) };
    });
    const calculateCashDiscount = window.AssistenciaShowcaseCashDiscount?.showcaseCashDiscountCents;
    if (typeof calculateCashDiscount !== "function") throw new Error("pricing_module_unavailable");
    return { ...item, promotionPriceCents: discount || null, discountPriceCents: active ? discount : null,
      ...(methodPrices ? { methodPrices } : {}),
      cashPriceCents: methodPrices ? Math.min(regularPrice, ...methodPrices.filter(option => option.method !== "PayJoy").map(option => option.priceCents)) : Math.max(1, base - calculateCashDiscount(item, base)),
      interestInstallments: terms, interestInstallment: terms.at(-1) || null };
  };
  const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dateInput = value => value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)).replace(" ", "T") : "";
  const inputDate = value => value && Number.isFinite(Date.parse(`${value}:00-03:00`)) ? new Date(`${value}:00-03:00`).toISOString() : null;
  window.assistenciaCatalogTools = { capacityInGb, variantIdentity, queryWords, searchMatches, effectivePricing, dateInput, inputDate };
})();
