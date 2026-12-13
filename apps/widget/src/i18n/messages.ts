// Widget i18n — flat klíčový slovník pro CS + EN.
// Widget je embed do cizí stránky, takže jazyk volíme přes ?lang=cs|en
// (nebo dle tenant.locale jako default — TODO).

export const messages = {
  cs: {
    // Page + headers
    onlineBooking: 'Online rezervace',
    notFound: 'Salon nenalezen',
    notFoundHelp: 'Zkontroluj, že máš v adrese správný slug salonu.',
    cantLoad: 'Nelze načíst informace o salonu.',
    loading: 'Načítám…',

    // Steps
    'step.branch': 'Pobočka',
    'step.service': 'Služba',
    'step.employee': 'Specialista',
    'step.datetime': 'Termín',
    'step.contact': 'Kontakt',
    'step.confirmation': 'Potvrzení',

    // BranchStep
    'branch.title': 'Vyber pobočku',
    'branch.subtitle': 'Kam chceš přijít na rezervaci?',

    // ServiceStep
    'service.title': 'Vyber službu',
    'service.addons': 'Chceš k tomu něco navíc?',
    'price.from': 'od',
    'price.free': 'Zdarma',
    'service.continue': 'Pokračovat',
    'service.loading': 'Načítám služby…',
    'service.none': 'Tento salon zatím nemá veřejně dostupné služby.',
    'service.error': 'Chyba při načítání služeb.',

    // EmployeeStep
    'employee.title': 'Vyber specialistu',
    'employee.forService': 'Pro službu',
    'employee.none': 'Tuto službu zatím nikdo nenabízí.',
    'employee.any': 'Kdokoli volný',
    'employee.anyHint': 'Nejvíc volných termínů',
    'common.back': '← Zpět',

    // DateTimeStep
    'datetime.title': 'Vyber termín',
    'waitlist.open': 'Dejte mi vědět, když se tento den uvolní termín',
    'waitlist.intro':
      'Když se v tento den termín uvolní, pošleme vám zprávu s odkazem na rezervaci.',
    'waitlist.name': 'Jméno a příjmení',
    'waitlist.phone': 'Telefon',
    'waitlist.submit': 'Zapsat na čekací listinu',
    'waitlist.done': 'Hotovo – ozveme se, jakmile se termín uvolní.',
    'waitlist.contactRequired': 'Vyplňte e-mail, nebo telefon.',
    'datetime.loading': 'Načítám termíny…',
    'datetime.noSlots': 'Pro tento den nejsou žádné volné termíny. Vyber jiný den.',
    'datetime.prevDay': 'Předchozí den',
    'datetime.nextDay': 'Další den',
    'datetime.locking': 'zamykám…',
    'datetime.slotTaken': 'Tento termín už si někdo zarezervoval. Vyber jiný.',
    'datetime.bookingError': 'Chyba při rezervaci',
    // Provozovatel zatím nepotvrdil svůj e-mail → online rezervace jsou vypnuté.
    // Klient musí pochopit, že chyba není u něj a co má dělat dál.
    'common.tenantUnverified':
      'Online rezervace jsou teď vypnuté — provozovatel ještě nedokončil ověření svého e-mailu. Zkus to prosím později, nebo se ozvi provozu přímo telefonem či e-mailem.',

    // ContactStep
    'contact.title': 'Tvoje údaje',
    'contact.name': 'Jméno a příjmení *',
    'contact.email': 'E-mail',
    'contact.phone': 'Telefon',
    'contact.emailOrPhone': 'Vyplňte e-mail, nebo telefon (stačí jedno).',
    'contact.note': 'Poznámka (volitelně)',
    'contact.submit': 'Potvrdit rezervaci',
    'contact.submitting': 'Potvrzuji…',
    'contact.gdpr':
      'Klikem na Potvrdit souhlasíš se zpracováním osobních údajů pro účely rezervace.',
    'contact.marketing': 'Chci dostávat novinky a nabídky salonu (odhlásit se lze kdykoli).',
    'contact.holdExpired': 'Časový limit pro dokončení rezervace vypršel. Vyber termín znovu.',
    'contact.genericError': 'Chyba',

    // ConfirmationStep
    'confirm.title': 'Rezervace potvrzena',
    'confirm.thanks': 'Děkujeme za rezervaci v {tenant}. Potvrzení jsme ti poslali emailem.',
    'confirm.reference': 'Číslo rezervace',
    'confirm.day': 'Den',
    'confirm.time': 'Čas',
    'confirm.newBooking': 'Vytvořit další rezervaci',
    'deposit.title': 'Záloha {amount}',
    'promo.label': 'Slevový nebo doporučovací kód',
    'intake.intro': 'Salon vás prosí o vyplnění krátkého formuláře před návštěvou.',
    'intake.submit': 'Odeslat formulář',
    'service.variant': 'vyberte variantu',
    'price.lowest30d': 'Nejnižší cena za posledních 30 dní:',
    'contact.forOther': 'Objednávám někoho jiného (dítě, partnera, kamaráda…)',
    'contact.otherName': 'Jméno toho, kdo přijde',
    'contact.relation': 'Vztah',
    'relation.child': 'dítě',
    'relation.partner': 'partner/ka',
    'relation.parent': 'rodič',
    'relation.friend': 'kamarád/ka',
    'relation.other': 'jiný',
    'confirm.pending': 'Salon rezervaci ještě potvrdí — pošleme vám zprávu.',
    'mobile.fee': 'doprava',
    'mobile.address': 'Adresa, kam přijedeme',
    'mobile.area': 'Jezdíme:',
    'intake.saved': 'Formulář uložen. Děkujeme.',
    'intake.signatureMissing': 'Chybí podpis.',
    'promo.referral':
      'Doporučení přijato – body vám i doporučiteli připíšeme po rezervaci (je potřeba e-mail).',
    'promo.apply': 'Použít',
    'promo.invalid': 'Tento slevový kód neplatí.',
    'promo.applied': 'Sleva uplatněna: {label}',
    'deposit.text':
      'Salon u této služby žádá zálohu. Zaplaťte ji prosím online, zbytek doplatíte na místě.',
    'deposit.pay': 'Zaplatit zálohu',
    'deposit.returned':
      'Děkujeme. Platbu zálohy k rezervaci {ref} zpracováváme; potvrzení přijde e-mailem.',

    // CountdownTimer
    'timer.expired': '⏱ Termín už není rezervovaný — vrať se prosím a vyber znovu.',
    'timer.lockedFor': '⏱ Slot je pro tebe zamknutý ještě',

    // Timetable (rozvrh lekcí)
    'timetable.title': 'Rozvrh lekcí',
    'timetable.prev': '‹ Předchozí',
    'timetable.next': 'Další ›',
    'timetable.thisWeek': 'Tento týden',
    'timetable.empty': 'V tomto týdnu nejsou žádné lekce.',
    'timetable.loading': 'Načítám rozvrh…',
    'timetable.spots': 'volných míst',
    'timetable.full': 'PLNO',
    'timetable.book': 'Rezervovat',
    'timetable.waitlist': 'Pořadník',
    'timetable.joinTitle': 'Přihlášení na lekci',
    'timetable.waitlistTitle': 'Zařazení do pořadníku',
    'timetable.joined': 'Hotovo! Přihlášení je potvrzené.',
    'timetable.waitlisted': 'Jsi v pořadníku. Dáme vědět, až se uvolní místo.',
    'timetable.cancel': 'Zrušit',
    'timetable.error': 'Něco se nepovedlo. Zkus to prosím znovu.',
    'timetable.pickSpot': 'Vyber si místo v sále',
    'timetable.spot': 'Místo',
    'timetable.spotTaken': 'Obsazeno',

    // Calendar (měsíční kalendář dostupnosti)
    'calendar.title': 'Objednat termín',
    'calendar.service': 'Služba',
    'calendar.pickService': '— vyber službu —',
    'calendar.noService': 'Tento podnik zatím nemá veřejné služby.',
    'calendar.prevMonth': '‹',
    'calendar.nextMonth': '›',
    'calendar.loading': 'Načítám dostupnost…',
    'calendar.pickDay': 'Vyber volný den v kalendáři.',
    'calendar.noSlots': 'V tento den už není volno.',
    'calendar.times': 'Volné časy',
    'calendar.booked': 'Hotovo! Rezervace je potvrzená.',
    'calendar.back': 'Zpět',
    'calendar.error': 'Něco se nepovedlo. Zkus to prosím znovu.',
  },
  en: {
    onlineBooking: 'Online booking',
    notFound: 'Salon not found',
    notFoundHelp: "Check that the salon's slug is correct in the URL.",
    cantLoad: 'Unable to load salon information.',
    loading: 'Loading…',

    'step.branch': 'Branch',
    'step.service': 'Service',
    'step.employee': 'Staff',
    'step.datetime': 'Date & time',
    'step.contact': 'Contact',
    'step.confirmation': 'Confirmation',

    'branch.title': 'Pick a branch',
    'branch.subtitle': 'Where would you like to come?',

    'service.title': 'Pick a service',
    'service.addons': 'Add anything extra?',
    'price.from': 'from',
    'price.free': 'Free',
    'service.continue': 'Continue',
    'service.loading': 'Loading services…',
    'service.none': "This salon doesn't have any public services yet.",
    'service.error': 'Failed to load services.',

    'employee.title': 'Pick a staff member',
    'employee.forService': 'For service',
    'employee.none': 'No one offers this service yet.',
    'employee.any': 'Anyone available',
    'employee.anyHint': 'Most free slots',
    'common.back': '← Back',

    'datetime.title': 'Pick a time slot',
    'waitlist.open': 'Let me know if a slot opens up on this day',
    'waitlist.intro': "If a slot opens up on this day, we'll message you a booking link.",
    'waitlist.name': 'Full name',
    'waitlist.phone': 'Phone',
    'waitlist.submit': 'Join the waitlist',
    'waitlist.done': "Done – we'll let you know as soon as a slot opens up.",
    'waitlist.contactRequired': 'Fill in an e-mail or a phone number.',
    'datetime.loading': 'Loading slots…',
    'datetime.noSlots': 'No free slots on this day. Pick another day.',
    'datetime.prevDay': 'Previous day',
    'datetime.nextDay': 'Next day',
    'datetime.locking': 'locking…',
    'datetime.slotTaken': 'Someone just booked this slot. Pick another.',
    'datetime.bookingError': 'Booking error',
    'common.tenantUnverified':
      'Online booking is switched off right now — the provider has not finished verifying their email yet. Please try again later, or contact them directly by phone or email.',

    'contact.title': 'Your details',
    'contact.name': 'Full name *',
    'contact.email': 'E-mail',
    'contact.phone': 'Phone',
    'contact.emailOrPhone': 'Fill in your e-mail or phone (one is enough).',
    'contact.note': 'Note (optional)',
    'contact.submit': 'Confirm booking',
    'contact.submitting': 'Confirming…',
    'contact.gdpr':
      'By clicking Confirm you agree to the processing of your personal data for booking purposes.',
    'contact.marketing': 'I want to receive news and offers from the salon (unsubscribe anytime).',
    'contact.holdExpired': 'Time limit for completing the booking expired. Pick a slot again.',
    'contact.genericError': 'Error',

    'confirm.title': 'Booking confirmed',
    'confirm.thanks': 'Thank you for booking at {tenant}. We sent you a confirmation email.',
    'confirm.reference': 'Reference number',
    'confirm.day': 'Day',
    'confirm.time': 'Time',
    'confirm.newBooking': 'Make another booking',
    'deposit.title': 'Deposit {amount}',
    'promo.label': 'Discount or referral code',
    'intake.intro': 'The salon asks you to fill in a short form before your visit.',
    'intake.submit': 'Send form',
    'service.variant': 'choose an option',
    'price.lowest30d': 'Lowest price in the last 30 days:',
    'contact.forOther': 'I am booking for someone else (child, partner, friend…)',
    'contact.otherName': 'Name of the person coming',
    'contact.relation': 'Relation',
    'relation.child': 'child',
    'relation.partner': 'partner',
    'relation.parent': 'parent',
    'relation.friend': 'friend',
    'relation.other': 'other',
    'confirm.pending': 'The salon still has to confirm the booking — we will let you know.',
    'mobile.fee': 'travel',
    'mobile.address': 'Address where we come',
    'mobile.area': 'We travel to:',
    'intake.saved': 'Form saved. Thank you.',
    'intake.signatureMissing': 'Signature missing.',
    'promo.referral':
      'Referral accepted – you and your friend get points after booking (e-mail required).',
    'promo.apply': 'Apply',
    'promo.invalid': 'This discount code is not valid.',
    'promo.applied': 'Discount applied: {label}',
    'deposit.text':
      'This service requires a deposit. Please pay it online; the rest is paid at the venue.',
    'deposit.pay': 'Pay deposit',
    'deposit.returned':
      "Thank you. We're processing the deposit for booking {ref}; you'll get an e-mail confirmation.",

    'timer.expired': '⏱ Slot reservation expired — please go back and pick again.',
    'timer.lockedFor': '⏱ Slot is locked for you for',

    // Timetable
    'timetable.title': 'Class schedule',
    'timetable.prev': '‹ Previous',
    'timetable.next': 'Next ›',
    'timetable.thisWeek': 'This week',
    'timetable.empty': 'No classes this week.',
    'timetable.loading': 'Loading schedule…',
    'timetable.spots': 'spots left',
    'timetable.full': 'FULL',
    'timetable.book': 'Book',
    'timetable.waitlist': 'Waitlist',
    'timetable.joinTitle': 'Join class',
    'timetable.waitlistTitle': 'Join waitlist',
    'timetable.joined': "Done! You're booked.",
    'timetable.waitlisted': "You're on the waitlist. We'll notify you when a spot opens.",
    'timetable.cancel': 'Cancel',
    'timetable.error': 'Something went wrong. Please try again.',
    'timetable.pickSpot': 'Pick your spot',
    'timetable.spot': 'Spot',
    'timetable.spotTaken': 'Taken',

    // Calendar
    'calendar.title': 'Book an appointment',
    'calendar.service': 'Service',
    'calendar.pickService': '— choose a service —',
    'calendar.noService': 'This business has no public services yet.',
    'calendar.prevMonth': '‹',
    'calendar.nextMonth': '›',
    'calendar.loading': 'Loading availability…',
    'calendar.pickDay': 'Pick an available day in the calendar.',
    'calendar.noSlots': 'No availability left on this day.',
    'calendar.times': 'Available times',
    'calendar.booked': 'Done! Your booking is confirmed.',
    'calendar.back': 'Back',
    'calendar.error': 'Something went wrong. Please try again.',
  },
} as const;

export type Lang = keyof typeof messages;
export type MessageKey = keyof (typeof messages)['cs'];

export function isLang(value: string | null | undefined): value is Lang {
  return value === 'cs' || value === 'en';
}
