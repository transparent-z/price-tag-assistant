"use strict";

const Pricing = (() => {
  const digits = "[0-9]+(?:,[0-9]{3})*(?:\\.[0-9]+)?";
  const money = "(?:(?:NT)?\\$)?(" + digits + ")(?:元)?";
  const chinese = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const count = "[0-9]+|[一二兩三四五六七八九十]";
  const number = value => Number(value.replaceAll(",", ""));
  const quantity = value => chinese[value] ?? Number(value);
  const sizePattern = new RegExp("(" + digits + ")(mL|L|kg|g|毫升|公升|公斤|公克|克|入|抽)(?![a-z])", "i");
  const headingPattern = /^(?:商品特價|限時特價|促銷價|特價|會員(?:專享|限定|特價|專屬優惠)|第[二2]件.*折|(?:兩|[二三四五六七八九十]|\d+)件(?:優惠|折.*)|任選.*件|加量優惠|(?:會員)?買.*送.*|滿.*件.*折)$/;
  const packageUnit = "[件瓶盒包組串條罐袋]";
  const foldPattern = "[0-9](?:\\.[0-9])?|10|[一二三四五六七八九十]";
  const singleKinds = ["sale", "timed", "member"];
  const bundleKinds = ["bundle", "mix", "volume"];
  const giftKinds = ["gift", "memberGift"];

  function parse(text, { heading = "", displayPrice = "", contentSize = "" } = {}) {
    const lines = text.normalize("NFKC").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const dense = value => value.normalize("NFKC").replace(/\s/g, "");
    const compact = lines.map(dense).join("\n");
    const conditions = [dense(heading), compact].join("\n");
    const matchMoney = label => [...new Set(Array.from(
      compact.matchAll(new RegExp("(?:" + label + ")[:：]?\\s*" + money, "g")),
      match => number(match[1])
    ))];
    const regular = matchMoney("非會員(?:售價|價)?|一般(?:售價|價)|單" + packageUnit + "(?:原價|售價|價)?|原價|(?<!會員)(?<!會員專屬)售價");
    const member = matchMoney("(?<!非)會員(?:專屬)?(?:售價|特價|價)");
    const bundle = compact.match(new RegExp("(?<!限購)(" + count + ")" + packageUnit + "(?:(?:組合|合計|特價|優惠|共)[:：]?\\s*|[:：]?\\s*(?=(?:NT)?\\$))" + money));
    const bundleDisplay = compact.match(new RegExp("^(" + digits + ")\\s*元?/(" + count + ")" + packageUnit + "$", "m"));
    const second = conditions.match(new RegExp("第[二2]" + packageUnit + "\\s*(?:打)?(" + foldPattern + ")折"));
    const gift = conditions.match(new RegExp("(會員)?買(" + count + ")" + packageUnit + "?送(" + count + ")" + packageUnit + "?"));
    const groupOff = conditions.match(new RegExp("(" + count + ")" + packageUnit + "折(" + digits + ")元"));
    const threshold = conditions.match(new RegExp("滿(" + count + ")" + packageUnit + "(?:打)?(" + foldPattern + ")折"));
    const mix = conditions.match(new RegExp("任選(" + count + ")" + packageUnit));
    const volume = /加量優惠/.test(conditions);
    const limit = compact.match(new RegExp("限購[:：]?\\s*(" + count + ")\\s*" + packageUnit));
    const dataLines = compact.split("\n");
    const size = dense(contentSize).match(sizePattern)
      ?? dataLines.filter(line => !/(?:元|[$])[/／]|每\d+/.test(line)).join("\n").match(sizePattern);
    const tissue = (dense(contentSize) || compact).match(/(\d+)抽[xX×*](\d+)包/);
    const featured = [...new Set(Array.from(
      compact.matchAll(new RegExp("^\\$?(" + digits + ")(?:元|\\n元)$", "gm")),
      match => number(match[1])
    ).filter(price => price > 0))];
    const memberHeading = /會員專享|會員限定|會員特價|會員專屬優惠|出示會員資格|限會員購買/.test(conditions);
    const saleHeading = /商品特價|限時特價|促銷價|(?:^|\n)特價/.test(conditions);
    const sale = matchMoney("商品特價|限時特價|促銷價|(?:^|\\n)特價");
    const featuredPrice = featured.length === 1 ? featured[0] : /^\d+(?:\.\d+)?$/.test(displayPrice) ? Number(displayPrice) : "";
    const specificKinds = [
      gift && (gift[1] || /會員限同品項/.test(compact) ? "memberGift" : "gift"),
      groupOff && "groupOff",
      threshold && "threshold",
      mix && "mix",
      volume && "volume",
      second && "second",
      (member.length || memberHeading) && "member",
      saleHeading && !memberHeading && (/限時特價/.test(conditions) ? "timed" : "sale")
    ].filter(Boolean);
    const promotionText = conditions.replace(/非會員(?:售價|價)?|促銷條件依價牌說明/g, "");
    const kind = specificKinds.length === 1 ? specificKinds[0]
      : specificKinds.length > 1 ? ""
      : bundle || bundleDisplay ? "bundle"
      : /會員|折|優惠|特價|買.*送|任選|滿.*件/.test(promotionText) ? "" : "none";
    const restricted = /會員限定|限會員|會員專屬|會員專享|會員買/.test(compact);
    const issues = [];
    if (regular.length !== 1) issues.push("請確認一般單價");
    if (!kind || member.length > 1 || sale.length > 1) {
      issues.push("請確認優惠類型與條件");
    }
    if (restricted && kind === "none" && !issues.includes("請確認優惠類型與條件")) {
      issues.push("請確認優惠類型與條件");
    }
    if (/限購/.test(compact) && !limit) issues.push("請確認優惠件數上限");
    if (/即期|加購|滿額|折抵|點數|APP|每天/i.test(compact)
      || (kind !== "timed" && /期限|期間|限時/.test(compact))
      || (kind !== "mix" && /指定/.test(compact))) issues.push("價牌可能另有適用條件，請向店員確認");
    const product = lines.map(line => line.replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1")).find(line => {
      const dense = line.replace(/\s/g, "");
      return /\p{Script=Han}/u.test(dense) && !headingPattern.test(dense)
        && !/^(?:商品編號|促銷條件|示意價牌|限購|同品項|每|原價|單件|非會員|一般|售價|會員專|\d|[$])/.test(dense);
    })?.split(sizePattern)[0].split(/(?:非會員|一般|單件|原價)(?:售價|價)?\s*[:$]?\s*\d/)[0].trim() ?? "";
    const grams = size && /^(kg|g|公克|公斤|克)$/i.test(size[2]);
    const labeledPrice = kind === "member" ? member : sale;
    const bundlePrice = bundle?.[2] ?? bundleDisplay?.[1];
    const offer = singleKinds.includes(kind) ? labeledPrice.length === 1 ? labeledPrice[0] : labeledPrice.length ? "" : featuredPrice
      : bundleKinds.includes(kind) ? bundlePrice ? number(bundlePrice) : featuredPrice
      : kind === "groupOff" ? number(groupOff[2]) : "";
    const group = { mix: mix?.[1], threshold: threshold?.[1], groupOff: groupOff?.[1], gift: gift?.[2], memberGift: gift?.[2] }[kind]
      ?? (bundleKinds.includes(kind) ? bundle?.[1] ?? bundleDisplay?.[2] : undefined);
    if ((singleKinds.includes(kind) || bundleKinds.includes(kind)) && offer === "") issues.push("請確認價牌上的優惠價格");
    const fold = kind === "second" ? second[1] : kind === "threshold" ? threshold[2] : "";
    return {
      product,
      regular: regular.length === 1 ? regular[0] : "",
      kind,
      offer,
      group: group ? quantity(group) : "",
      free: giftKinds.includes(kind) ? quantity(gift[3]) : "",
      fold: fold ? quantity(fold) : "",
      limit: limit ? quantity(limit[1]) : "",
      restricted,
      size: tissue ? Number(tissue[1]) * Number(tissue[2])
        : size ? number(size[1]) * (/^(l|kg|公升|公斤)$/i.test(size[2]) ? 1000 : 1) : "",
      unit: tissue ? "sheet" : size?.[2] === "入" ? "piece" : grams ? "g" : "mL",
      issues
    };
  }

  function calculate({ regular, kind, quantity: count, member, restricted, offer, group, fold, free, limit, size, unit }) {
    if (!kind) throw Error("請確認價牌的優惠類型。");
    if (!Number.isFinite(regular) || regular <= 0 || !Number.isInteger(count) || count < 1) throw Error("請確認一般單價和購買件數。");
    if (limit != null && (!Number.isInteger(limit) || limit < 1)) throw Error("優惠件數上限須為正整數。");
    const regularCents = Math.round(regular * 100);
    const offerCents = Math.round(offer * 100);
    let required = 1;
    let groupCents = regularCents;
    const gift = giftKinds.includes(kind);
    if (singleKinds.includes(kind)) {
      if (!Number.isFinite(offer) || offer <= 0) throw Error("請填寫優惠單價。");
      groupCents = offerCents;
    }
    if (bundleKinds.includes(kind)) {
      if (!Number.isInteger(group) || group < 2 || !Number.isFinite(offer) || offer <= 0) throw Error("請填寫完整的多件優惠條件。");
      required = group;
      groupCents = offerCents;
    }
    if (kind === "second") {
      if (!Number.isFinite(fold) || fold < 0 || fold > 10) throw Error("請填寫 0 到 10 之間的第二件折數。");
      required = 2;
      // v19: the discounted item is rounded up to a whole 元 (no decimals at the checkout)
      groupCents = regularCents + Math.ceil(regularCents * Math.round(fold * 10) / 100 / 100 - 1e-9) * 100;
    }
    if (gift) {
      if (!Number.isInteger(group) || group < 1 || !Number.isInteger(free) || free < 1) throw Error("請確認買幾件、送幾件。");
      required = group;
      groupCents = group * regularCents;
    }
    if (kind === "groupOff") {
      if (!Number.isInteger(group) || group < 2 || !Number.isFinite(offer) || offer <= 0 || offerCents >= group * regularCents) throw Error("請確認每組折抵條件。");
      required = group;
      groupCents = group * regularCents - offerCents;
    }
    if (kind === "threshold") {
      if (!Number.isInteger(group) || group < 2 || !Number.isFinite(fold) || fold < 0 || fold > 10) throw Error("請確認件數門檻及折數。");
      required = group;
    }
    if (groupCents > required * regularCents) throw Error("優惠金額高於一般售價，請核對價牌。");
    const eligible = member || (!["member", "memberGift"].includes(kind) && !restricted);
    if (gift) {
      // v19: the quantity is the number of items taken to the checkout, free ones included
      // (buy 1 get 1 at 39: taking 2 costs 39, taking 3 costs 78).
      const set = group + free;
      const maxSets = limit == null ? Infinity : Math.floor(limit / set);
      const sets = eligible ? Math.min(Math.floor(count / set), maxSets) : 0;
      const rest = count - sets * set;
      // a partly filled set: the paid items come first, then the free ones
      const restSets = eligible && sets < maxSets && rest >= group ? 1 : 0;
      const paid = eligible ? sets * group + (sets < maxSets ? Math.min(rest, group) : rest) : count;
      const gifted = count - paid;
      const total = paid * regularCents / 100;
      return {
        total,
        average: total / count,
        unitPrice: size > 0 ? total / count / size * (unit === "piece" ? 1 : 100) : null,
        single: regularCents / 100,
        discounted: gifted ? sets * set + (restSets ? rest : 0) : 0,
        eligible, required: set, gifted, received: count, paid,
        extraFree: restSets ? set - rest : 0
      };
    }
    const available = kind !== "none" && eligible ? Math.min(count, limit ?? count) : 0;
    const groups = Math.floor(available / required);
    const discounted = kind === "threshold" && groups ? available : groups * required;
    const dealCents = kind === "threshold" ? Math.ceil(discounted * regularCents * Math.round(fold * 10) / 100 / 100 - 1e-9) * 100 : groups * groupCents;
    const total = (dealCents + (count - discounted) * regularCents) / 100;
    const single = groups && required === 1 ? groupCents / 100 : regularCents / 100;
    const unitBase = unit === "piece" ? 1 : 100;
    return { total, average: total / count, unitPrice: size > 0 ? total / count / size * unitBase : null, single, discounted, eligible, required };
  }

  return { parse, calculate };
})();

if (typeof module !== "undefined") module.exports = Pricing;

