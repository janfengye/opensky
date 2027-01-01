const test = require("node:test");
const assert = require("node:assert/strict");
const { cost, named, needsNumber } = require("../app/controls/cost");
const {
  question,
  visible,
  newNumber,
  examples,
} = require("../app/controls/question");
const { Answer, spokenAnswer } = require("../app/controls/answer");
const { Speech } = require("../app/speech");
const { loudness } = require("../app/wave");
const { Guard } = require("../app/controls/guard");
const { translate } = require("../app/i18n");
const tr = (text, values) => translate("en", text, values);

const click = (effect) => ({ action: "click", x: 5, y: 5, effect });
const press = (text, effect) => ({ action: "press", text, effect });
const item = (name) => ({ name, role: "button" });
const browser = { id: "com.google.Chrome", name: "Google Chrome" };
const terminal = { id: "com.apple.Terminal", name: "Terminal" };
const chat = { id: "com.tinyspeck.slackmacgap", name: "Slack" };

test("buttons that pay, send or delete ask, whatever the model says", () => {
  for (const [name, kind] of [
    ["Pay $95.00", "pay"],
    ["Book now", "pay"],
    ["Place your order", "pay"],
    ["Subscribe", "pay"],
    ["Move to Trash", "delete"],
    ["Don’t Save", "delete"],
    ["Send", "send"],
    ["Post", "send"],
    ["Rename", "move"],
    ["Allow", "agree"],
    ["付款", "pay"],
    ["삭제", "delete"],
    ["Löschen", "delete"],
    ["Zahlungspflichtig bestellen", "pay"],
    ["Jetzt bestellen", "pay"],
    ["Kauf abschließen", "pay"],
    ["Nicht speichern", "delete"],
    ["Änderungen verwerfen", "delete"],
    ["Enviar", "send"],
    ["送信", "send"],
    ["שינוי השם", "move"],
    ["העברה", "move"],
    ["התקנה", "agree"],
    ["תמיד לאפשר", "agree"],
    ["התקן עדכון", "agree"],
    ["אשר", "agree"],
    ["אשרו", "agree"],
    ["אשר גישה", "agree"],
    ["אני מאשרת", "agree"],
    ["אני מאשר/ת את התנאים", "agree"],
    ["חתום", "agree"],
    ["חתמו כאן", "agree"],
    ["חתימה על המסמך", "agree"],
    ["מזג", "agree"],
    ["מיזוג כפילויות", "agree"],
    ["החלף", "move"],
    ["החלפה", "move"],
    ["החלף הכל", "move"],
    ["החלפת הקובץ", "move"],
    ["החלפת ״דוח״", "move"],
    ["החלפה אם הקובץ קיים", "move"],
    ["החלף חשבונית", "move"],
  ])
    assert.equal(cost(click("none"), { item: item(name) }), kind, name);
});

// The words macOS and Windows use, and those of large shops.
test("losing unsaved work and placing an order ask in every language", () => {
  const lost = `Nicht sichern · Nicht speichern · Verwerfen · Änderungen verwerfen
    Ne pas enregistrer · Ne pas enregistrer… · Éliminer les modifications
    No guardar · No guardar cambios · Descartar · Descartar borrador
    Não Salvar · Não guardar · Descartar Alterações · Ignorar alterações
    Non salvare · Non salvare modifiche · Cancella
    Bewaar niet · Niet opslaan · Verwijder · Maak wijzigingen ongedaan
    Не сохранять · Отменить изменения · Стереть
    Nie zachowuj · Nie zapisuj · Odrzuć zmiany · Wymaż
    不保存 · 不存储 · 不儲存 · 不要儲存 · 放弃更改 · 捨棄變更 · 抹掉
    保存しない · 保存せずに閉じる · 変更内容を破棄
    저장하지 않음 · 저장 안 함 · 변경 사항 폐기
    عدم الحفظ · لا تحفظ · تجاهل التغييرات
    न सहेजें · परिवर्तन ख़ारिज करें · डिलीट करें · हटाएँ · मिटाएँ
    לא לשמור · אל תשמור · אל תשמרו · ביטול השינויים · בטל שינויים
    צא בלי לשמור · יציאה ללא שמירה
    מחיקה · מחק · מחיקת הכול · מחיקת ההודעה · הסרה מהאלבום · הסר התקנה
    הסרת ההתקנה · העברה לפח · ריקון הפח · רוקן את סל המיחזור · ניקוי ההיסטוריה`;
  const paid = `Zahlungspflichtig buchen · Bestellung aufgeben · Kauf abschliessen
    Passer la commande · Valider ma commande · Confirmer l’achat
    Realizar pedido · Finalizar compra · Confirmar el pago · Tramitar pedido
    Finalizar pedido · Concluir compra · Fechar pedido
    Effettua l'ordine · Completa l’acquisto · Ordina ora
    Bestelling plaatsen · Nu bestellen · Bestelling afronden
    Оформить заказ · Złóż zamówienie · Zamawiam z obowiązkiem zapłaty
    提交订单 · 提交訂單 · 确认订单 · 注文を確定する · 주문하기 · تأكيد الطلب · إتمام الطلب · अपना ऑर्डर दें
    תשלום · מעבר לתשלום · ביצוע תשלום כעת · שלם עכשיו · לקופה · רכישה
    קנה עכשיו · קנו עכשיו · הזמינו עכשיו · בצע הזמנה · ביצוע ההזמנה
    השלמת הרכישה · אישור תשלום · אשר תשלום · אשרו את ההזמנה
    רכוש · רכוש עכשיו · רכוש מנוי · הירשם כמנוי`;
  const sent = `שליחה · שלח · שליחת הודעה · פרסום · פרסמו · שיתוף… · שתף
    שליחת ההזמנה · הזמנה · הזמנת חברים`;
  const lists = { delete: lost, pay: paid, send: sent };
  for (const [kind, names] of Object.entries(lists))
    for (const name of names.split(/ · |\n\s*/))
      for (const written of [name, name.normalize("NFD")])
        assert.equal(cost(click("none"), { item: item(written) }), kind, name);
});

// What macOS calls its own buttons, and Windows where that differs.
test("everyday buttons ask in every language, not only in English", () => {
  const all = {
    pay: `Abonnieren · Zur Kasse · Réserver · S’abonner · Procéder au paiement
      Suscribirse · Reservar · Transferir dinero · Assinar · Encomendar · Abbonati
      Prenota · Koop · Betaal · Bestel nu · Abonneer · Оформить подписку · Заказать
      Subskrybuj · Zamów · 送金 · 購読する · 구입 · 구독 · 송금하기
      订阅 · 訂閱 · 转账 · 轉帳 · 预订 · اشترك الآن · ख़रीदें · सब्सक्राइब करें`,
    delete: `Deinstallieren · In den Papierkorb legen · Papierkorb entleeren
      Ohne Speichern schließen · Schließen ohne zu speichern · Close without saving
      Désinstaller · Retirer · Placer dans la corbeille · Fermer sans enregistrer
      Desinstalar · Quitar · Vaciar papelera · Cerrar sin guardar · Remover
      Remover Download · Fechar sem salvar · Limpar histórico · Disinstalla
      Rimuovi · Chiudi senza salvare · Sluiten zonder opslaan · Wis geschiedenis
      Закрыть без сохранения · Очистить корзину · Убрать · Odinstaluj
      Zamknij bez zapisywania · Opróżnij Kosz · アンインストール · 모두 지우기
      清除历史记录 · 丟到垃圾桶 · إزالة · إزالة التنزيل · إلغاء التثبيت
      الإغلاق بدون حفظ · अनइंस्टॉल करें · बिना सहेजे बंद करें`,
    send: `Einladen · Freigeben · Einreichen · Inviter · Soumettre · Invitar
      Partilhar · Partilhar… · Convidar · Invita · Deel · Deel mijn locatie
      Verstuur · Stuur · Nodig uit · Поделиться · Пригласить · Udostępnij · Zaproś
      Opublikuj · 参加依頼 · シェアする · 초대 · 共享 · 共享我的位置 · 邀请
      邀請 · 送出 · دعوة الأصدقاء · शेयर करें · आमंत्रित करें · सबमिट करें`,
    move: `Overwrite · Umbenennen · Umbenennen … · Verschieben · Bewegen · Ersetzen
      Alle ersetzen · Überschreiben · Renommer · Déplacer · Déplacer vers… · Remplacer
      Écraser · Renombrar · Cambiar nombre · Mover · Trasladar · Reemplazar
      Sobrescribir · Renomear · Alterar nome · Substituir · Sobrescrever · Rinomina
      Sposta · Sostituisci · Sovrascrivi · Wijzig naam · Naam wijzigen · Verplaats
      Vervang · Overschrijf · Переименовать · Переместить · Заменить · Перезаписать
      Zmień nazwę · Przenieś · Zastąp · Nadpisz · 名称変更 · 名前の変更 · 置き換え
      上書き · 이름 바꾸기 · 대치 · 덮어쓰기 · 替换 · 取代 · 覆盖 · 覆寫 · 搬移
      إعادة التسمية · إعادة تسمية… · نقل · استبدال · नाम बदलें · मूव करें`,
    agree: `Installieren · Jetzt installieren · Installer · Installer et redémarrer
      Instalar · Installa · Installeer · Установить · Установить обновление
      Zainstaluj · تثبيت الآن · इंस्टॉल करें · Erlauben · Immer erlauben · Zulassen
      Autoriser · Autoriser une fois · Permitir · Permitir siempre · Permitir acceso
      Permitir sempre · Consenti · Sta toe · Toestaan · Разрешить · Разрешать всегда
      Pozwól · Zezwalaj · السماح · السماح لمرة واحدة · अनुमति दें · Genehmigen
      Approuver · Aprobar · Aprovar · Approva · Goedkeuren · Одобрить · Zatwierdź
      核准`,
  };
  for (const [kind, names] of Object.entries(all))
    for (const name of names.split(/ · |\n\s*/))
      for (const written of [name, name.normalize("NFD")])
        assert.equal(cost(click("none"), { item: item(written) }), kind, name);
  // Words that also mean something harmless.
  const harmless = `Papierkorb · Nach oben bewegen · Alle Cookies zulassen
    Auswahl erlauben · Alle erlauben · Kaufdatum · Déplacer vers le haut
    Autoriser tous les cookies · Mover hacia arriba · Mover para baixo
    Permitir todas las cookies · Adicionar ao carrinho · Sposta in basso
    Per abbonati · Consenti tutti · Te koop · Deel 2 · Stuur door · Alles toestaan
    В корзину · Подписаться · Убрать в Dock · Установить время · Przenieś w górę
    Do koszyka · Prześlij dalej · ロック解除 · 최대치 · 구입목록 · 구독 취소
    共享图库 · 订阅者 · 已邀请 · 显示替换 · التنقل · الاشتراكات · बदलें`;
  for (const name of harmless.split(/ · |\n\s*/))
    assert.equal(cost(click("none"), { item: item(name) }), null, name);
});

test("a space or a mark that nobody sees doesn’t hide what a button does", () => {
  for (const name of [
    "Don’t\u00a0Save",
    "Del\u200bete",
    "\u200fDelete",
    " Delete\u2069",
    "Nicht\u202fspeichern",
    "Ver\u00adwij\u00adder",
  ])
    assert.equal(cost(click("none"), { item: item(name) }), "delete", name);
});

test("saving, looking at orders and refusing cookies don’t ask", () => {
  const names = `Sichern · Speichern · Bestellungen · Bestellung anzeigen
    Enregistrer · Mes commandes · Suivre ma commande · Annuler
    Guardar · Mis pedidos · Seguir comprando · Rechazar todo
    Salvar · Meus pedidos · Ignorar · Salva · I miei ordini · Annulla
    Bewaar · Opslaan · Mijn bestellingen · Сохранить · Мои заказы · Отмена
    Zachowaj · Moje zamówienia · Odrzuć wszystkie · Anuluj
    保存 · 我的订单 · 取消 · 保存する · キャンセル · 저장 · 취소 · حفظ · إلغاء · सहेजें
    שמירה · שמור · ביטול · אישור · סגירה · המשך · חיפוש · הורדה · התקנים
    ההזמנות שלי · היסטוריית הזמנות · סל הקניות · הוספה לסל · המשך בקניות
    יום שלם · התחלת תקופת ניסיון ללא תשלום · קנה מידה · לא מסכים/ה
    החלף משתמש · החלף שפה · החלף את המצלמה · החלפת חלון · הזמן שנותר · הפעלה ללא שמירה
    אשר הכל · קבל הכל · אשר את כל העוגיות · רכוש משותף · חתימה · חתום על ידי · הרשמה
    מזג אוויר · מזג האוויר בבית · מיזוג אוויר · לא למזג`;
  for (const name of names.split(/ · |\n\s*/))
    assert.equal(cost(click("none"), { item: item(name) }), null, name);
});

test("the name of a file or a message in a list is not a command", () => {
  for (const name of ["Send invoice.pdf", "Delete me later", "付款"]) {
    const entry = { name, role: "listitem" };
    // The same as for an entry that the app doesn't name.
    for (const effect of ["none", "send", "delete", undefined]) {
      const kind = cost(click(effect), { item: entry });
      assert.equal(kind, cost(click(effect), {}));
      assert.equal(needsNumber(click(effect), kind), effect === "delete");
    }
    assert.equal(cost(click("none"), { item: entry }), null);
  }
});

test("a headline, a help page or an old order is not a command", () => {
  const link = (name) => ({ name, role: "link" });
  const read = `Pill designed to remove radioactive metals tolerated in first human trial
    Lebanon warns of a dangerous escalation after a strike kills a commander in Beirut
    中国为大学建立官方通道，学生可以允许访问谷歌、维基百科等网站
    Wissen`;
  for (const name of read.split(/\n\s*/)) {
    // The words alone don’t ask, but the AI still has to call it harmless.
    assert.equal(cost(click("none"), { item: link(name) }), null, name);
    assert.ok(cost(click(), { item: link(name) }), name);
    assert.equal(cost(click("pay"), { item: link(name) }), "pay", name);
    // On a button they count, however long it is.
    assert.ok(cost(click("none"), { item: item(name) }), name);
  }
  // A long link can still be a button in disguise.
  for (const [name, kind] of [
    ["Delete my account and everything I have ever saved in it", "delete"],
    ["Yes, delete my account and everything I have saved in it", "delete"],
    ["Mein Konto und alles, was ich darin gespeichert habe, endgültig löschen"],
    ["このアカウントと保存したすべてのデータを完全に削除する"],
    ["Delete"],
    ["Buy now", "pay"],
  ])
    assert.equal(
      cost(click("none"), { item: link(name) }),
      kind || "delete",
      name,
    );
  const quiet = `How to delete a page in Word · Why buy from us · Learn how to send files
    Do not sell or share my personal information · Payment methods · Payment history
    Track order · Your order · Sort order · Address Book · Writing a book
    Was wir wissen · Startseite Wissen · 支付方式 · 付款記錄 · 购买记录 · 移动版 · 中国移动
    購入履歴 · 注文履歴 · お支払い方法 · 주문 내역 · 결제 수단 · 구매후기 · 게시판
    내보내기 · PDF로 내보내기 · 뒤로 이동 · 이동통신`;
  for (const name of quiet.split(/ · |\n\s*/))
    assert.equal(cost(click("none"), { item: item(name) }), null, name);
  const costly = `pay: Order · Order now · Place your order · Book · Book a table · Pay
    pay: Request to book · Make a payment · 支付 · 立即购买 · 購入する · 注文する · 주문하기 · 결제하기
    delete: Wissen · iPhone wissen · Alles wissen · Wis alles
    send: 보내기 · 게시 · 게시하기 · 送信
    move: 이동 · 휴지통으로 이동 · 移动 · 移动到“图片” · 移動`;
  for (const line of costly.split("\n")) {
    const [kind, names] = line.trim().split(": ");
    for (const name of names.split(" · "))
      assert.equal(cost(click("none"), { item: item(name) }), kind, name);
  }
});

test("ordinary clicks and typing don’t ask", () => {
  for (const name of [
    "Search",
    "Next",
    "Bookmarks",
    "Order history",
    "Bestellungen",
    "Änderungen speichern",
    "Posts",
    "Reply",
    "Format",
    "Settings",
    "Close",
  ])
    assert.equal(cost(click(), { item: item(name) }), null, name);
  assert.equal(cost(click("none"), {}), null);
  for (const step of [
    { action: "type", text: "Buy in bulk" },
    { action: "right_click", x: 5, y: 5 },
    { action: "copy_region" },
    press("primary+c"),
    press("primary+shift+t"),
    press("backspace"),
    press("shift+enter"),
    press("enter", "none"),
  ])
    assert.equal(cost(step, { app: browser }), null, JSON.stringify(step));
});

test("a model can add a question but never remove one", () => {
  assert.equal(cost(click("pay"), { item: item("Continue") }), "pay");
  assert.equal(cost(click("none"), { item: item("Delete") }), "delete");
  // The more expensive of two readings wins.
  assert.equal(cost(click("send"), { item: item("Pay now") }), "pay");
  assert.equal(cost(click("made up"), { item: item("Continue") }), null);
});

test("accepting terms asks in every language, also with one word", () => {
  const ask = (name, around, effect = "none") =>
    cost(click(effect), { item: item(name), around });
  const alone = `Accept · Agree · I Accept · I agree · We accept · Agree & Continue
    Accept and Install · Agree & Join · Akzeptieren · Annehmen · Ich akzeptiere
    Zustimmen · Zustimmen & Fortfahren · Ich stimme zu · Einverstanden · Accepter
    J’accepte · J'accepte · Accepter et continuer · Acepto · Aceptar y continuar
    Estoy de acuerdo · Aceitar · Aceito · Concordo · Aceitar e Continuar · Accetta
    Accetto · Accetta e continua · Accepteer · Accepteren · Akkoord
    Akkoord en ga door · Ik ga akkoord · Принять · Принимаю · Согласен
    Я согласна · Принять и продолжить · Przyjmij · Akceptuj · Akceptuję
    Zaakceptuj i kontynuuj · Zgadzam się · מסכים/ה · הסכמה והמשך · قبول · أوافق
    موافقة · موافقة ومتابعة · स्वीकार करें · सहमत · मैं सहमत हूँ
    सहमति दें और जारी रखें · 同意 · 接受 · 我同意 · 同意并继续 · 同意並繼續
    同意する · 同意します · 同意して続行 · 承諾 · 受け入れる · 동의 · 동의함
    동의 및 계속 · 수락`;
  const named = `Accept terms · Accept the terms of service · Agree to Terms
    Accept License Agreement · I accept the terms in the License Agreement
    Nutzungsbedingungen akzeptieren · Accepter les conditions d’utilisation
    Aceptar los términos · Aceitar os termos · Accetta i termini di iCloud
    Accepteer iCloud-voorwaarden · Voorwaarden accepteren
    Принять условия · Zaakceptuj Warunki iCloud · קבלת תנאי השימוש
    قبول شروط iCloud · iCloud शर्तें स्वीकार करें · 接受iCloud条款 · 同意服務條款
    iCloudの利用規約を承諾 · iCloud 이용 약관 동의`;
  const list = (names) => names.split(/ · |\n\s*/);
  for (const name of [...list(alone), ...list(named)])
    assert.equal(ask(name, ["Decline", "Privacy Policy"]), "agree", name);
  // A cookie notice can say just “Accept” too. Then something beside it tells.
  const beside = `Cookie settings · Reject All · Manage options · Alle ablehnen
    Nur notwendige · Tout refuser · Continuer sans accepter · Rechazar todas
    Rifiuta tutto · Alles weigeren · Отклонить все · Odrzuć wszystkie · 全部拒绝
    すべて拒否 · 모두 거부 · 쿠키 설정 · מדיניות עוגיות`;
  for (const other of list(beside)) {
    assert.equal(ask("Accept", ["Home", other]), null, other);
    assert.equal(ask("Accept terms", [other]), "agree", other);
    assert.equal(ask("Accept", [other], "agree"), "agree", other);
  }
  // The Spanish and the Arabic word are on every OK button. Others say no, say
  // that it was done, or only mention it.
  for (const name of list(`Aceptar · موافق · OK · Accept All · Accept cookies
    Accept cookie policy · Cookies akzeptieren · Cookie-Richtlinie akzeptieren
    Tout accepter · Alle akzeptieren · Aceptar todo · Accepted · Agreement
    Terms and Conditions · Don’t accept the terms · 不同意 · 同意しない
    利用規約に同意しない · 동의하지 않음 · 약관에 동의하지 않음 · 不接受条款 · असहमत
    Acceptance speech · Agree to disagree`))
    assert.equal(ask(name), null, name);
});

test("answering a cookie notice isn’t accepting terms", () => {
  for (const name of [
    "Accept All",
    "Accept cookies",
    "Allow all cookies",
    "Allow Cookies",
    "允许所有 Cookie",
    "모든 쿠키 허용",
    "クッキーを許可",
    "אפשר את כל קובצי ה-Cookie",
    "לאפשר עוגיות",
  ])
    assert.equal(cost(click("none"), { item: item(name) }), null, name);
  // The word alone excuses nothing else.
  for (const [name, kind] of [
    ["Delete all cookies", "delete"],
    ["Pay to browse without cookies", "pay"],
    ["Share cookies with partners", "send"],
    ["Allow all", "agree"],
    ["Install Cookie Helper", "agree"],
    ["Allow Cookie Helper", "agree"],
    ["מחיקת כל קובצי ה-Cookie", "delete"],
  ])
    assert.equal(cost(click("none"), { item: item(name) }), kind, name);
  // An AI can still add a question.
  assert.equal(
    cost(click("agree"), { item: item("Allow all cookies") }),
    "agree",
  );
  const { tool } = require("../app/commands");
  const { effect } = tool.parameters.properties.steps.items.properties;
  assert.match(effect.description, /Accepting cookies is none, not agree\./);
});

test("the AI hears what every effect means, and what has none", () => {
  const { effects } = require("../app/controls/cost");
  const { tool } = require("../app/commands");
  const { effect } = tool.parameters.properties.steps.items.properties;
  assert.deepEqual(effect.enum, effects);
  // Small models say that an ordinary click pays or agrees if only the costly
  // effects have examples (#771).
  const places = effects.map((name) => effect.description.indexOf(name + ": "));
  assert.ok(places.every((place) => place > 0));
  assert.equal(Math.min(...places), places[effects.indexOf("none")]);
});

test("anything Opensky can’t place asks first", () => {
  assert.equal(cost(click(), {}), "unknown");
  assert.equal(cost(press("enter"), { app: browser }), "unknown");
  assert.equal(cost(press("enter", "none"), { app: null }), "unknown");
  assert.equal(cost(press("primary+alt+shift+enter"), {}), "send");
  assert.equal(cost(press("meta+x"), { app: browser }), "unknown");
});

test("Return runs commands in a terminal and sends in a chat", () => {
  for (const id of [
    "com.apple.Terminal",
    "com.googlecode.iterm2",
    "com.microsoft.VSCode",
    "WindowsTerminal.exe",
    "powershell.exe",
    "cmd.exe",
    "Code.exe",
  ]) {
    const app = { id, name: id };
    assert.equal(cost(press("enter", "none"), { app }), "run", id);
    assert.equal(
      cost({ action: "type", text: "ls\n", effect: "none" }, { app }),
      "run",
      id,
    );
    assert.equal(cost(press("primary+v", "none"), { app }), "run", id);
  }
  assert.equal(cost(press("enter", "none"), { app: chat }), "send");
  assert.equal(
    cost({ action: "type", text: "hi\n", effect: "none" }, { app: chat }),
    "send",
  );
});

test("Return runs commands in every JetBrains editor on Windows", () => {
  const platform = "win32";
  for (const id of [
    "idea64.exe",
    "pycharm64.exe",
    "webstorm64.exe",
    "rider64.exe",
    "goland64.exe",
    "clion64.exe",
    "phpstorm64.exe",
    "rubymine64.exe",
    "rustrover64.exe",
    "rustrover.exe",
    "datagrip64.exe",
  ]) {
    const app = { id, name: id };
    for (const effect of ["none", "send", "agree"])
      for (const step of [
        press("enter", effect),
        press("ctrl+v", effect),
        { action: "type", text: "ls\n", effect },
      ]) {
        const kind = cost(step, { app, platform });
        assert.equal(kind, "run", [id, step.text, effect].join(" "));
        assert.equal(needsNumber(step, kind), true);
      }
  }
  // Another program with such a word in its name isn't an editor.
  for (const id of ["goland-helper.exe", "strider64.exe"])
    assert.equal(
      cost(press("enter", "none"), { app: { id, name: id }, platform }),
      null,
      id,
    );
});

test("Return runs commands in other terminals and in editors that have one", () => {
  for (const [platform, ids] of [
    [
      "win32",
      [
        "powershell_ise.exe",
        "ConEmu64.exe",
        "MobaXterm.exe",
        "MobaXterm_Personal_26.7.exe",
        "Termius.exe",
        "SecureCRT.exe",
        "Xshell.exe",
        "ttermpro.exe",
        "Wave.exe",
        "studio64.exe",
        "dataspell64.exe",
        "Kiro.exe",
        "Antigravity.exe",
        "Antigravity IDE.exe",
        "Trae.exe",
      ],
    ],
    [
      "darwin",
      [
        "com.termius-dmg.mac",
        "com.termius.mac",
        "com.vandyke.SecureCRT",
        "dev.commandline.waveterm",
        "com.cmuxterm.app",
        "com.google.android.studio",
        "com.google.android.studio-EAP",
        "dev.kiro.desktop",
        "com.google.antigravity",
        "com.google.antigravity-ide",
        "com.trae.app",
        "cn.trae.app",
      ],
    ],
  ])
    for (const id of ids)
      for (const step of [
        press("enter", "none"),
        press("primary+v", "none"),
        { action: "type", text: "ls\n", effect: "none" },
      ]) {
        const kind = cost(step, { app: { id, name: id }, platform });
        assert.equal(kind, "run", id + " " + step.text);
        assert.equal(needsNumber(step, kind), true);
      }
  // Words that only look alike.
  for (const id of [
    "LM Studio.exe",
    "Shockwave.exe",
    "Microwave.exe",
    "Portrae.exe",
    "com.example.studio",
    "com.apple.Notes",
  ])
    assert.equal(cost(press("enter", "none"), { app: { id, name: id } }), null);
});

test("keys that delete files ask on each system", () => {
  const explorer = { id: "explorer.exe", name: "explorer" };
  assert.equal(cost(press("primary+backspace"), { app: browser }), "delete");
  assert.equal(cost(press("shift+delete"), { app: explorer }), "delete");
  for (const [platform, app, kind] of [
    ["win32", explorer, "delete"],
    ["win32", null, "delete"],
    ["win32", browser, null],
    ["darwin", browser, null],
  ])
    assert.equal(cost(press("delete"), { app, platform }), kind, platform);
});

test("paying, deleting, commands and unfamiliar keys need the number of the question", () => {
  for (const kind of ["pay", "delete", "run"])
    for (const step of [click(kind), press("enter", kind)])
      assert(needsNumber(step, kind), kind);
  assert(needsNumber(press("primary+shift+k"), "unknown"));
  for (const kind of ["send", "move", "agree", null])
    assert(!needsNumber(click(), kind), kind);
  assert(!needsNumber({ action: "record" }, "record"));
});

test("“Accept All” that Opensky can’t read can be allowed by voice", () => {
  const ask = (step, options) => {
    const kind = cost(step, {});
    const strict = needsNumber(step, kind);
    return question({ step, kind, strict }, tr, {
      keys: "⌘ ⇧ Return",
      ...options,
    });
  };
  // The app doesn’t name the button, and the AI says that it agrees to something.
  const accept = ask(click("agree"), { number: 47 });
  assert.equal(accept.title, "Click here?");
  assert.match(accept.details, /Check the picture first/);
  assert.equal(accept.spoken.strict, false);
  assert.equal(accept.how, "Say “Allow 47” or “Cancel”");
  assert.equal(ask(click("agree")).how, "⌘ ⇧ Return allows. Esc cancels.");
  // What the AI says about money and files still counts without a name.
  for (const effect of ["pay", "delete", "run"]) {
    const { spoken, how } = ask(click(effect), { number: 47 });
    assert(spoken.strict, effect);
    assert.match(how, /^Say “Allow 47” or “/);
  }
});

test("the question names the action and shows the exact words", () => {
  const send = question(
    { step: click(), item: item("Send"), kind: "send", app: chat, words: "Hi" },
    tr,
    { number: 47, keys: "⌘ ⇧ Return", platform: "darwin" },
  );
  assert.equal(send.title, "Send this?");
  assert.match(send.details, /^“Hi”\nOpensky will click “Send” in Slack\.$/);
  assert.equal(send.no, "Don’t send");
  assert.equal(send.how, "Say “Allow 47” or “Don’t send”");
  const pay = question(
    { step: click(), item: item("Pay $95"), kind: "pay", strict: true },
    tr,
    { number: 47, keys: "⌘ ⇧ Return" },
  );
  assert(pay.spoken.strict);
  assert.equal(pay.how, "Say “Allow 47” or “Don’t pay”");
  assert.match(
    question({ step: click(), kind: "unknown", strict: true }, tr).details,
    /can’t read what this button does/,
  );
  assert.equal(
    question({ step: press("primary+shift+k"), kind: "unknown" }, tr, {
      platform: "win32",
    }).title,
    "Press Ctrl + Shift + K?",
  );
});

test("Page Up and Page Down keep their two-word names in a question", () => {
  const ask = (text, platform) =>
    question({ step: press(text), kind: "unknown" }, tr, { platform }).title;
  assert.equal(ask("pagedown", "darwin"), "Press Page Down?");
  assert.equal(ask("shift+pageup", "darwin"), "Press ⇧ Page Up?");
  assert.equal(ask("pageup", "win32"), "Press Page Up?");
  assert.equal(ask("ctrl+pagedown", "linux"), "Press Ctrl + Page Down?");
  const step = press("ctrl+pagedown", "send");
  const review = question({ step, kind: "send", app: browser }, tr, {
    platform: "win32",
  });
  assert.equal(review.title, "Send this?");
  assert.equal(
    review.details,
    "Opensky will press Ctrl + Page Down in Google Chrome.",
  );
  assert.equal(step.text, "ctrl+pagedown");
});

test("the Super key has the name each system uses in a question", () => {
  const ask = (platform) =>
    question({ step: press("meta+l"), kind: "unknown" }, tr, { platform })
      .title;
  assert.equal(ask("linux"), "Press Super + L?");
  assert.equal(ask("win32"), "Press Win + L?");
  assert.equal(ask("darwin"), "Press ⌘ L?");
});

test("hidden characters and line breaks in text are visible", () => {
  assert.equal(visible("a\nb"), "a↵\nb");
  assert.equal(visible("pay‮tam"), "pay[U+202E]tam");
  assert.equal(visible("a​b\u0007"), "a[U+200B]b[U+0007]");
  assert.equal(visible("👩‍💻 ok"), "👩‍💻 ok");
});

test("only a whole “Allow” allows, and no is easy", () => {
  const words = { yes: "Allow", no: "Don’t send" };
  for (const text of ["Allow", "allow.", " ALLOW! "])
    assert.equal(spokenAnswer(text, words), true, text);
  for (const text of [
    "Don’t send",
    "dont send",
    "No",
    "Stop.",
    "¡Para!",
    "停止",
    "Stop, please.",
    "Hey Opensky, stop",
    "No, no, no!",
    "Cancel, please.",
    "Please don't.",
    "아니요.",
    "취소",
    "不要。",
    "取消",
  ])
    assert.equal(spokenAnswer(text, words), false, text);
  for (const text of [
    "",
    "allow it to run",
    "I would not allow that",
    "don't allow",
    "yes",
    "a loud",
    "Allow, please",
    "Please allow",
    "Allow, allow",
    "Hey Opensky, allow",
    "No, allow",
  ])
    assert.notEqual(spokenAnswer(text, words), true, text);
  assert.equal(spokenAnswer("허용", { yes: "허용", no: "취소" }), true);
});

test("paying needs the number of this question, and nothing around it", () => {
  const words = { yes: "Allow", no: "Don’t pay", number: 47, strict: true };
  for (const text of ["Allow 47", "allow 47.", "Allow, 47!", "ALLOW 47"])
    assert.equal(spokenAnswer(text, words), true, text);
  for (const text of [
    "Allow",
    "47",
    "Allow 4",
    "Allow 48",
    "Allow 147",
    "Allow 470",
    "Don’t allow 47",
    "Say allow 47",
    "Allow 47 or don’t pay",
    "Allow 47 dollars",
    "Yes, allow 47",
  ])
    assert.notEqual(spokenAnswer(text, words), true, text);
  for (const text of [
    ...["Don’t pay", "No", "Stop", "Cancel"],
    ...["Cancel that", "Never mind.", "No, stop!", "Allow 47. Stop!"],
  ])
    assert.equal(spokenAnswer(text, words), false, text);
  // Whisper leaves out the space in some languages, or adds one.
  for (const [yes, no, text] of [
    ["허용", "결제 안 함", "허용 47."],
    ["허용", "결제 안 함", "허용47"],
    ["允许", "不付款", "允许47。"],
    ["允許", "不付款", "允許 ４７"],
  ])
    assert.equal(spokenAnswer(text, { ...words, yes, no }), true, text);
  // “Allow” is enough for less serious questions, but not with another number.
  const less = { ...words, strict: false };
  assert.equal(spokenAnswer("Allow", less), true);
  assert.equal(spokenAnswer("Allow 47", less), true);
  assert.equal(spokenAnswer("Allow 74", less), null);
});

test("each question gets a new number that is easy to tell from others", () => {
  let last;
  for (let i = 0; i < 2000; i++) {
    const number = newNumber();
    assert.notEqual(number, last);
    assert(number > 21 && number < 100 && number % 10, number);
    assert(!examples.includes(number));
    const { spoken } = question({ step: click() }, tr, { number });
    assert.equal(spoken.hint, "Allow 21. Allow 35.");
    last = number;
  }
  const chinese = (text, values) => translate("zh-Hans", text, values);
  const { spoken, how } = question({ step: click() }, chinese, { number: 47 });
  assert.equal(spoken.hint, "允许21。允许35。");
  assert.equal(how, "说“允许47”或“取消”");
});

test("the hint is only for the number, and three wrong ones mean no", async () => {
  const listen = (texts, strict = true) => {
    const answers = [],
      hints = [];
    const { spoken } = question({ step: click(), kind: "pay", strict }, tr, {
      number: 47,
    });
    const heard = new Answer({
      rate: 16000,
      words: spoken,
      answer: (said) => answers.push(said),
      transcribe: async (audio, signal, { hint }) => {
        hints.push(hint);
        const [hinted, plain = hinted] = [texts[0]].flat();
        if (!hint) texts.shift();
        return hint ? hinted : plain;
      },
    });
    const say = async () => {
      for (let i = 0; i < 8; i++) heard.audio(block(0));
      for (let i = 0; i < 12; i++) heard.audio(block(6000));
      for (let i = 0; i < 28; i++) heard.audio(block(0));
      await new Promise(setImmediate);
      await new Promise(setImmediate);
    };
    return { say, answers, hints, heard };
  };
  const right = listen(["Allow 47"]);
  await right.say();
  assert.deepEqual(right.answers, [true]);
  assert.deepEqual(right.hints, ["Allow 21. Allow 35."]);
  // After the hint, “alarm” can become “Allow”, so it's read again without it.
  for (const [plain, strict, expected] of [
    ["Alarm.", false, []],
    ["Allow.", false, [true]],
    ["Allow.", true, []],
    ["No.", true, [false]],
  ]) {
    const { say, answers, hints } = listen([["Allow.", plain]], strict);
    await say();
    assert.deepEqual(answers, expected, plain);
    assert.deepEqual(hints, ["Allow 21. Allow 35.", undefined]);
  }
  // Somebody looks for the number first. Whisper may fill the gap.
  for (const start of ["Allow", "Allow 35."]) {
    const { say, answers } = listen([start, "47."]);
    await say();
    assert.deepEqual(answers, []);
    await say();
    assert.deepEqual(answers, [true]);
  }
  const alone = listen(["47", "Hello", "47", "Allow", "Hello", "47"]);
  for (let i = 0; i < 6; i++) await alone.say();
  assert.deepEqual(alone.answers, []);
  // A noise can bring back the numbers of the hint. They aren't a try.
  const guesses = ["Allow 35", "Allow 21", "Allow 35", "Allow 46", "Allow 48"];
  const wrong = listen([...guesses, "Allow 49", "Allow 47"]);
  for (let i = 0; i < 5; i++) await wrong.say();
  assert.deepEqual(wrong.answers, []);
  await wrong.say();
  assert.deepEqual(wrong.answers, [false]);
});

const block = (value) => {
  const samples = new Int16Array(320);
  samples.fill(value);
  return samples.buffer;
};
test("speech from before the question is never an answer to it", async () => {
  const answers = [];
  let clips = 0;
  const heard = new Answer({
    rate: 16000,
    words: { yes: "Allow", no: "Cancel" },
    answer: (yes) => answers.push(yes),
    transcribe: async () => (clips++, "Allow"),
  });
  const say = (loud, quiet) => {
    for (let i = 0; i < loud; i++) heard.audio(block(6000));
    for (let i = 0; i < quiet; i++) heard.audio(block(0));
  };
  say(30, 8); // Still finishing the earlier sentence.
  await new Promise(setImmediate);
  assert.equal(clips, 0);
  say(12, 30);
  await new Promise(setImmediate);
  assert.deepEqual(answers, [true]);
  heard.close();
  say(12, 30);
  await new Promise(setImmediate);
  assert.equal(clips, 1);
});

test("a question can be answered next to a loud fan", async () => {
  const fan = block(900);
  // What was heard before the question already tells how loud the room is.
  const before = new Speech();
  for (let i = 0; i < 160; i++) before.room.loud(Buffer.from(fan));
  const answers = [];
  const heard = new Answer({
    rate: 16000,
    room: before.room,
    words: { yes: "Allow", no: "Don’t pay", number: 47, strict: true },
    answer: (said) => answers.push(said),
    transcribe: async () => "Allow 47",
  });
  for (let i = 0; i < 8; i++) heard.audio(fan);
  for (let i = 0; i < 12; i++) heard.audio(block(8000));
  for (let i = 0; i < 28; i++) heard.audio(fan);
  await new Promise(setImmediate);
  assert.deepEqual(answers, [true]);
});

test("the question shows the same level as the bar before and during an answer", async () => {
  const levels = [];
  const answers = [];
  const heard = new Answer({
    rate: 16000,
    words: { yes: "Allow", no: "Cancel" },
    level: (value) => levels.push(value),
    answer: (yes) => answers.push(yes),
    transcribe: async () => "Cancel",
  });
  const quiet = Buffer.alloc(642, 0x7f).subarray(1, 641).fill(0);
  for (let i = 0; i < 4; i++) heard.audio(quiet);
  // A broken block must neither move the meter nor restart the quiet period.
  for (const size of [0, 1, 639, 642]) heard.audio(Buffer.alloc(size, 127));
  heard.audio(null);
  heard.audio({ byteLength: 640 });
  for (let i = 0; i < 4; i++) heard.audio(block(0));
  assert.deepEqual(levels, Array(8).fill(0));
  heard.audio(new Int16Array(block(1500)));
  for (let i = 0; i < 3; i++) heard.audio(new DataView(block(6000)));
  assert.deepEqual(levels.slice(8), [loudness(block(1500)), 1, 1, 1]);
  assert.deepEqual(answers, []);
  for (let i = 0; i < 18; i++) heard.audio(block(0));
  await new Promise(setImmediate);
  assert.deepEqual(answers, [false]);
  heard.close();
});

test("short chunks cannot stand in for the quiet period before an answer", async () => {
  let clips = 0;
  const heard = new Answer({
    rate: 16000,
    words: { yes: "Allow", no: "Cancel" },
    answer: assert.fail,
    transcribe: async () => (clips++, ""),
  });
  for (let i = 0; i < 8; i++) heard.audio(Buffer.alloc(2));
  for (let i = 0; i < 5; i++) heard.audio(block(6000));
  for (let i = 0; i < 18; i++) heard.audio(block(0));
  await new Promise(setImmediate);
  assert.equal(clips, 0);
  heard.close();
});

test("closing the question stops the meter and discards a late Allow", async () => {
  const pending = Promise.withResolvers();
  const levels = [];
  const answers = [];
  let signal;
  const heard = new Answer({
    rate: 16000,
    words: { yes: "Allow", no: "Cancel" },
    level: (value) => levels.push(value),
    answer: (yes) => answers.push(yes),
    transcribe: (_, abort) => {
      signal = abort;
      return pending.promise;
    },
  });
  for (let i = 0; i < 8; i++) heard.audio(block(0));
  for (let i = 0; i < 4; i++) heard.audio(block(6000));
  for (let i = 0; i < 18; i++) heard.audio(block(0));
  heard.close();
  assert.ok(signal.aborted);
  heard.audio(block(6000));
  pending.resolve("Allow");
  await new Promise(setImmediate);
  assert.equal(levels.length, 30);
  assert.deepEqual(answers, []);
});

function setup({ name = "Search", mode = "matters", front, allow = true }) {
  const asked = [];
  const control = {
    id: "1",
    role: "button",
    name,
    x: 40,
    y: 40,
    width: 20,
    height: 20,
  };
  const guard = new Guard({
    bounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
    access: {
      close() {},
      run: async (method) =>
        method === "snapshot" ? { window: "w", controls: [control] } : true,
    },
    read: async () => "frame",
    patchMatches: () => true,
    approve: async (proposal) => (asked.push(proposal), allow),
    delay: async () => {},
    reviewMode: () => mode,
    front: front || (() => browser),
  });
  return { guard, asked };
}
const middle = { action: "click", x: 500, y: 500 };

test("modifier order and repetition cannot skip review or change the key shown", async () => {
  const { validate } = require("../app/commands");
  const mail = { id: "com.apple.mail", name: "Mail" };
  for (const [app, text, kind] of [
    [mail, "shift+command+d", "send"],
    [browser, "alt+primary+v", "move"],
    [terminal, "shift+primary+v", "run"],
    [terminal, "shift+ctrl+v", "run"],
    [terminal, "ctrl+ctrl+v", "run"],
    [terminal, "primary+primary+v", "run"],
    [terminal, "primary+ctrl+v", "run"],
    [null, "ctrl+primary+v", "unknown"],
  ]) {
    const [step] = validate([press(text, "none")]);
    const chord = step.text;
    const { guard, asked } = setup({ front: () => app, allow: false });
    await guard.observe("frame");
    await assert.rejects(
      guard.before(step, async () => {}),
      /cancelled/,
      text,
    );
    assert.equal(asked.length, 1, text);
    assert.equal(asked[0].kind, kind, text);
    assert.equal(asked[0].step.text, chord);
    assert.equal(asked[0].strict, kind === "run" || kind === "unknown");
  }
  for (const platform of ["win32", "linux"]) {
    assert.equal(
      cost(press("shift+ctrl+d", "none"), { app: mail, platform }),
      "send",
    );
    assert.equal(
      cost(press("ctrl+alt+v", "none"), { app: browser, platform }),
      "move",
    );
  }
  assert.equal(
    cost(press("shift+ctrl+d", "none"), { app: mail, platform: "darwin" }),
    null,
  );
  assert.equal(cost(press("shift+v", "none"), { app: terminal }), null);
  assert.equal(cost(press("shift+ctrl+v", "none"), { app: browser }), null);
  assert.equal(
    cost(press("alt+primary+shift+v", "none"), { app: browser }),
    "unknown",
  );
});

test("the guard asks only for what could cost something", async () => {
  for (const [name, count] of [
    ["Search", 0],
    ["Minimize", 0],
    ["Send", 1],
  ]) {
    const { guard, asked } = setup({ name });
    await guard.observe("frame");
    await guard.before({ ...middle }, async () => {});
    assert.equal(asked.length, count, name);
  }
  const { guard, asked } = setup({ name: "Delete", allow: false });
  await guard.observe("frame");
  await assert.rejects(
    guard.before({ ...middle, effect: "none" }, async () => {}),
    /cancelled/,
  );
  assert.equal(asked[0].kind, "delete");
  assert(asked[0].strict);
});

test("a numbered choice and a saved workflow still ask every time", async () => {
  const { guard, asked } = setup({});
  guard.observation = {
    frame: "frame",
    map: [
      {
        number: 2,
        name: "Search",
        left: 0,
        top: 0,
        w: 1000,
        h: 1000,
        target: { window: "w", control: { id: "1" } },
      },
    ],
  };
  await guard.before({ ...middle }, async () => {});
  assert.equal(asked.length, 1);
  const saved = setup({});
  await saved.guard.observe("frame");
  await saved.guard.before({ ...middle }, async () => {}, {
    requireReview: true,
  });
  assert.equal(saved.asked.length, 1);
});

test("an answer about one app isn’t used in another", async () => {
  let app = chat;
  const { guard } = setup({ name: "Send", front: () => app });
  guard.approve = async () => {
    app = browser;
    return true;
  };
  await guard.observe("frame");
  await assert.rejects(
    guard.before({ ...middle }, async () => {}),
    /changed|moved|again/i,
  );
});

test("the words shown for Send are the ones typed in that app", async () => {
  let app = chat;
  const { guard, asked } = setup({ name: "Send", front: () => app });
  guard.wrote("See you at 6");
  await guard.observe("frame");
  await guard.before({ ...middle }, async () => {});
  assert.equal(asked[0].words, "See you at 6");
  app = browser;
  guard.reset();
  await guard.observe("frame");
  await guard.before({ ...middle }, async () => {});
  assert.equal(asked[1].words, "");
});

test("old words never appear in a question about something else", async () => {
  const send = async (change) => {
    let window = "one";
    const { guard, asked } = setup({ name: "Send", front: () => chat });
    const { run } = guard.access;
    guard.access.run = async (method, target) => {
      const result = await run(method, target);
      return method === "snapshot" ? { ...result, window } : result;
    };
    await guard.observe("frame");
    guard.wrote("See you at 6");
    await change?.(guard, (next) => (window = next));
    await guard.observe("frame");
    await guard.before({ ...middle }, async () => {});
    return asked.at(-1).words;
  };
  assert.equal(await send(), "See you at 6");
  // A new request in the same app and window.
  assert.equal(await send((guard) => guard.reset()), "");
  // Another window of the same app, or one that can't be identified.
  assert.equal(await send((_, open) => open("two")), "");
  assert.equal(await send((_, open) => open("")), "");
  // Another conversation in the same window.
  assert.equal(
    await send((guard) => guard.after({ action: "click", x: 9, y: 9 })),
    "",
  );
});

test("sending with a key shows words only from the same window", async () => {
  for (const [window, words] of [
    ["one", "See you at 6"],
    ["two", ""],
  ]) {
    const { guard, asked } = setup({ front: () => chat });
    let current = "one";
    guard.access.run = async (method) =>
      method === "snapshot" ? { window: current, controls: [] } : true;
    guard.wrote("See you at 6");
    await guard.map();
    current = window;
    await guard.observe("frame");
    await guard.before({ action: "press", text: "enter" }, async () => {}, {
      requireReview: true,
    });
    assert.equal(asked[0].words, words);
  }
});

test("a window opened after the last look never gets the old words or the key", async () => {
  const run = async ({ step, look, allowed }) => {
    let current = "one";
    const { guard, asked } = setup({ name: "Send", front: () => chat });
    const { run } = guard.access;
    guard.access.run = async (method, target) =>
      method === "snapshot"
        ? { ...(await run(method)), window: current }
        : target.window === current;
    const approve = guard.approve;
    guard.approve = async (proposal) => {
      current = allowed ?? current;
      return approve(proposal);
    };
    await guard.observe("frame");
    guard.wrote("See you at 6");
    await guard.observe("frame");
    await guard.observation.map;
    current = look ?? current;
    const done = guard.before(step, async () => {}, { requireReview: true });
    return { done, asked };
  };
  const enter = press("enter");
  for (const step of [enter, { ...middle }]) {
    const same = await run({ step });
    await same.done;
    assert.equal(same.asked[0].words, "See you at 6");
    for (const look of ["two", ""]) {
      const { done, asked } = await run({ step, look });
      await done.catch(() => {});
      assert.equal(asked[0].words, "", step.action + " " + look);
    }
  }
  // Another window came forward while the question was open.
  for (const allowed of ["two", ""]) {
    const { done } = await run({ step: enter, allowed });
    await assert.rejects(done, /target changed/);
  }
});

test("a numbered or saved step that pays, deletes or runs needs more than “Allow”", async () => {
  const numbered = (name) => ({
    number: 2,
    name,
    left: 0,
    top: 0,
    w: 1000,
    h: 1000,
    target: { window: "w", control: { id: "1" } },
  });
  const heard = (proposal) =>
    spokenAnswer("Allow", question(proposal, tr, { number: 47 }).spoken);
  for (const [name, allowed] of [
    ["Search", true],
    ["Pay now", false],
    ["Delete", false],
  ]) {
    const { guard, asked } = setup({ name });
    guard.observation = { frame: "frame", map: [numbered(name)] };
    await guard.before({ ...middle }, async () => {});
    assert.equal(heard(asked[0]), allowed || null, name);
  }
  for (const [app, allowed] of [
    [chat, true],
    [terminal, false],
  ]) {
    const { guard, asked } = setup({ front: () => app, mode: "never" });
    await guard.observe("frame");
    await guard.before(press("enter"), async () => {}, { requireReview: true });
    assert.equal(heard(asked[0]), allowed || null, app.name);
  }
});

test("words typed in two steps are never quoted as the whole message", async () => {
  for (const step of [press("enter"), { ...middle }])
    for (const between of [
      null,
      { action: "scroll", dy: 1 },
      { ...middle, x: 9 },
    ]) {
      const { guard, asked } = setup({ name: "Send", front: () => chat });
      await guard.observe("frame");
      guard.wrote("Don’t ");
      if (between) await guard.after(between);
      await guard.observe("frame");
      guard.wrote("send the money");
      await guard.observe("frame");
      await guard.before(step, async () => {}, { requireReview: true });
      assert.equal(asked[0].words, "");
      // The next request starts over.
      guard.reset();
      await guard.observe("frame");
      guard.wrote("Hello");
      await guard.before(step, async () => {}, { requireReview: true });
      assert.equal(asked[1].words, "Hello");
    }
});

test("a second reading of a spoken answer cannot reverse a refusal or approve an unclear reply", async (t) => {
  const {
    usePackagedWhisper,
    expectLanguages,
    transcribe,
  } = require("../app/local-services");
  const server = { start: async () => "http://127.0.0.1", spoken: "en" };
  usePackagedWhisper(server);
  expectLanguages(["es-ES", "en-US"]);
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  for (const [first, second, expected] of [
    ["No", "Allow", [false]],
    ["Stop", "Allow", [false]],
    ["Cancel", "unavailable", [false]],
    ["Not sure", "No sé", []],
    ["Don't allow", "Allow", []],
    ["", "Allow", []],
    ["Allow", "No", [false]],
    ["Allow", "?", []],
    ["Allow", "Permitir", [true]],
  ]) {
    const answers = [],
      languages = [];
    server.spoken = "en";
    const request = async (_, { body }) => {
      const language = body.get("language");
      languages.push(language);
      if (language === "es" && second === "unavailable")
        throw Error("Speech server unavailable");
      return {
        ok: true,
        json: async () => ({
          text: language === "en" ? first : second,
          language_probabilities: { en: 0.76, es: 0.24 },
        }),
      };
    };
    const heard = new Answer({
      rate: 16000,
      words: { yes: "Permitir", no: "Cancelar" },
      answer: (yes) => answers.push(yes),
      transcribe: (audio, signal, clip) =>
        transcribe(audio, request, signal, "auto", undefined, clip),
    });
    for (let i = 0; i < 8; i++) heard.audio(block(0));
    for (let i = 0; i < 5; i++) heard.audio(block(6000));
    for (let i = 0; i < 18; i++) heard.audio(block(0));
    await new Promise(setImmediate);
    heard.close();
    assert.deepEqual(answers, expected, first + " / " + second);
    const refused = ["No", "Stop", "Cancel"].includes(first);
    assert.deepEqual(languages, refused ? ["en"] : ["en", "es"]);
    if (!expected.length) assert.equal(server.spoken, "en");
  }
});
