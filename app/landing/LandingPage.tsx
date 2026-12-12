import Link from 'next/link';
import { Icon, type IconName } from './Icon';
import { BrandMark, DeliverIllustration, OrchestrateIllustration, UnderstandIllustration } from './Illustrations';
import LegacyGuestInvite from './LegacyGuestInvite';
import SectionNavigation from './SectionNavigation';
import styles from './landing.module.css';

const ecosystem: { name: string; icon: IconName }[] = [
  { name: 'VAANI', icon: 'mic' },
  { name: 'MAYA', icon: 'headphones' },
  { name: 'Worker Assistant', icon: 'room' },
  { name: 'Service Orchestration', icon: 'layers' },
  { name: 'Robot Delivery', icon: 'robot' },
];

const features = [
  {
    title: 'Understand',
    description: 'Receive guest requests through natural conversations in their preferred language, without language barriers or unnecessary calls.',
    Illustration: UnderstandIllustration,
  },
  {
    title: 'Orchestrate',
    description: 'Automatically route requests to the right hotel department, notify available staff, track progress, and escalate service delays.',
    Illustration: OrchestrateIllustration,
  },
  {
    title: 'Deliver',
    description: 'Coordinate staff and robot deliveries, keep guests informed, and complete service requests through one connected workflow.',
    Illustration: DeliverIllustration,
  },
];

const statistics = [
  { value: '3', label: 'Voice assistants for guests, reception and workers' },
  { value: '2', label: 'Service departments for food, beverages and housekeeping' },
  { value: '1', label: 'Connected hotel operations platform' },
  { value: '360°', label: 'Connected guest-to-service workflow' },
];

const waveform = [
  10, 19, 15, 25, 45, 28, 46, 55, 39, 21, 29, 36, 56, 25, 16, 33, 47, 63, 38, 19,
  21, 35, 27, 20, 42, 55, 38, 31, 48, 26, 16, 24, 41, 59, 40, 27, 18, 28, 43, 30,
  25, 39, 58, 32, 48, 67, 51, 34, 23, 28, 18, 9,
];

function LandingNavbar() {
  return <header className={styles.header}>
    <nav className={styles.navbar} aria-label="Main navigation">
      <Link href="/" className={styles.brand}><BrandMark />Mehmaan</Link>
      <div className={styles.navItems}>
        <SectionNavigation />
        <div className={styles.navActions}>
          <Link href="/login" prefetch={false} className={styles.button}>Login</Link>
          <a href="#contact" className={styles.primary + ' ' + styles.button}><Icon name="arrow" />Talk to us</a>
        </div>
      </div>
    </nav>
  </header>;
}

function VoiceLink({ inArtwork = false }: { inArtwork?: boolean }) {
  return <Link href="/login?tab=voice" prefetch={false} className={inArtwork ? styles.voiceButton : styles.button}
    aria-label={inArtwork ? 'Try it out — open the voice assistant' : undefined}
    title="Open the existing voice assistant">
    <Icon name="mic" />Try it out
  </Link>;
}

function HeroSection() {
  return <section className={styles.hero} aria-labelledby="hero-title">
    <div className={styles.heroContent}>
      <h1 id="hero-title">Less operational work.<br />More hospitality.</h1>
      <p>Our human-like AI assistants understand guest requests, coordinate hotel teams, and manage service workflows from request to delivery.</p>
      <div className={styles.heroActions}>
        <a href="#contact" className={styles.primary + ' ' + styles.button}>Schedule a demo</a>
        <VoiceLink />
      </div>
    </div>
    <div className={styles.heroVisual}>
      <svg className={styles.waveform} viewBox="0 0 416 76" aria-hidden="true">
        {waveform.map((height, index) => <line key={index} x1={4 + index * 8} x2={4 + index * 8}
          y1={(76 - height) / 2} y2={(76 + height) / 2} />)}
      </svg>
      <VoiceLink inArtwork />
    </div>
  </section>;
}

function EcosystemStrip() {
  return <section id="platform" className={styles.ecosystem} aria-labelledby="ecosystem-title">
    <h2 id="ecosystem-title">One connected hospitality ecosystem</h2>
    <ul>{ecosystem.map(({ name, icon }) => <li key={name}><Icon name={icon} />{name}</li>)}</ul>
  </section>;
}

function FeaturesSection() {
  return <section id="how-it-works" aria-labelledby="features-title">
    <div className={styles.intro}>
      <h2 id="features-title">Elevate your hospitality</h2>
      <p>Simplify everyday hotel operations so your team can focus on creating exceptional guest experiences.</p>
    </div>
    <div className={styles.features}>
      {features.map(({ title, description, Illustration }) => <article className={styles.feature} key={title}>
        <div className={styles.illustration} aria-hidden="true"><Illustration /></div>
        <div className={styles.featureCopy}><h3>{title}</h3><p>{description}</p></div>
      </article>)}
    </div>
  </section>;
}

function OperationalImpact() {
  return <section aria-labelledby="impact-title">
    <div className={styles.impact}><h2 id="impact-title">Empowering hotels to deliver exceptional stays</h2></div>
    <dl className={styles.statistics}>
      {statistics.map(({ value, label }) => <div key={value}><dt>{value}</dt><dd>{label}</dd></div>)}
    </dl>
  </section>;
}

function EditorialClosing() {
  return <section id="about" className={styles.editorial} aria-labelledby="about-title">
    <div><h2 id="about-title">Mehmaan</h2><p>AI-powered hospitality</p></div>
    <p>From the first guest request to the final delivery, Mehmaan connects guests, receptionists, service teams and robotics through one intelligent, multilingual hospitality ecosystem.</p>
  </section>;
}

function ContactOptions() {
  const address = process.env.MEHMAAN_CONTACT_EMAIL?.trim();
  const contactHref = address && /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/u.test(address)
    ? 'mailto:' + encodeURIComponent(address).replace('%40', '@') + '?subject=Mehmaan%20demo%20inquiry'
    : undefined;

  return <section id="contact" className={styles.contact} tabIndex={-1} aria-labelledby="contact-title">
    <div>
      <h2 id="contact-title">Talk to us</h2>
      <p>{contactHref
        ? 'Email us about your hotel and the workflows you’d like to see in a demo.'
        : 'Online booking is currently unavailable. Explore a recorded robot delivery in the public hotel preview.'}</p>
    </div>
    <div className={styles.heroActions}>
      {contactHref && <a href={contactHref} className={styles.primary + ' ' + styles.button}>Email a demo request</a>}
      <Link href="/simulation/preview" prefetch={false} className={(contactHref ? '' : styles.primary + ' ') + styles.button}>Open hotel preview<Icon name="arrow" /></Link>
    </div>
  </section>;
}

export default function LandingPage() {
  return <div className={styles.landing}>
    <LegacyGuestInvite />
    <LandingNavbar />
    <main>
      <div className={styles.frame}><HeroSection /><EcosystemStrip /></div>
      <div className={styles.separator} aria-hidden="true" />
      <div className={styles.frame}>
        <FeaturesSection />
        <OperationalImpact />
        <EditorialClosing />
        <ContactOptions />
      </div>
    </main>
  </div>;
}
