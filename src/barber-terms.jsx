import React, { useEffect } from 'react';
import { Printer } from 'lucide-react';
import { barberTermsDate, barberTermsVersion } from '../functions/barber-terms';
import { useI18n } from './i18n';
import { SettingsButton } from './settings';
import { Brand, Button } from './ui';

export const barberTermsUrl = '?terms=barber';

const sections = [
  ['Using ChairMarks', 'ChairMarks provides software for reservations, QR check-ins, loyalty rewards, and customer ratings. These terms apply when you apply for or use a barber account. Provide accurate information about yourself and the barbershop you represent.'],
  ['Shop, employer, and sponsor permission', 'You may submit an application directly. Before representing a shop, offering services, or operating a chair, obtain any permission required from the shop owner, employer, sponsor (kafeel), or relevant authority. You are responsible for your work authorization, licenses, and compliance with Saudi law. Creating an account or receiving platform approval does not grant any of those permissions.'],
  ['Fair use', 'Confirm check-ins only for services actually provided. Do not create fake accounts, check-ins, bookings, rewards, or reviews. Do not impersonate a shop, manipulate ratings, misuse customer information, harass anyone, or bypass platform safeguards.'],
  ['Violations and compensation', 'ChairMarks may investigate reports and remove fraudulent activity or suspend access. If a proven material breach causes loss, ChairMarks may seek agreed compensation of SAR 1,500, subject to applicable Saudi law and any adjustment by the competent court. ChairMarks will notify you of the allegation and give you an opportunity to respond before pursuing the amount.'],
  ['Responsibility for barber services', 'You are responsible for the services you provide, your conduct, and your arrangements with the shop owner, employer, or sponsor. ChairMarks does not verify those arrangements or take responsibility for unauthorized use of a shop or chair by an applicant. These terms do not exclude any obligation or liability that the law requires ChairMarks to retain.'],
  ['Questions or reports', 'If a shop is listed without your permission, or you believe a barber account is being misused, report it through the ChairMarks support channel or ask the ChairMarks operator to investigate. These terms are governed by the laws of Saudi Arabia.'],
];

export function BarberTerms() {
  const { t, locale } = useI18n();
  useEffect(() => {
    document.title = `${t('Barber Terms and Conditions')} | ChairMarks`;
  }, [t]);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'Asia/Riyadh' }).format(new Date(barberTermsDate + 'T12:00:00+03:00'));
  return <main className="terms-page">
    <header className="terms-header"><a href="./" aria-label="ChairMarks"><Brand /></a>
      <div className="top-actions"><SettingsButton /></div>
    </header>
    <article className="panel terms-document">
      <div className="terms-title">
        <div><h1>{t('Barber Terms and Conditions')}</h1>
          <p className="muted"><time dateTime={barberTermsDate} title={barberTermsVersion}>{t('Version {date}', { date })}</time></p>
        </div>
        <Button variant="secondary" className="terms-export" onClick={() => window.print()}>
          <Printer size={18} aria-hidden="true" />{t('Save as PDF')}
        </Button>
      </div>
      {sections.map(([title, body]) => <section key={title}><h2>{t(title)}</h2><p>{t(body)}</p></section>)}
    </article>
  </main>;
}
