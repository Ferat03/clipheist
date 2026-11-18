import Footer from '../components/Footer.jsx';
import Nav from '../components/Nav.jsx';

const TERMS = [
  ['What ClipHeist does', 'ClipHeist finds highlight moments in YouTube videos you link to and lets you preview and download those moments.'],
  [
    'Your content, your responsibility',
    'Only clip videos you own or have permission to use. You are responsible for how you publish clips and for following YouTube’s and each platform’s rules and copyright law.'
  ],
  ['Plans and refunds', 'Starter credits never expire. Pro renews monthly until you cancel. Lifetime is a one-time payment. Any purchase can be refunded within 7 days.'],
  ['Fair use of the service', 'Automated scraping, reselling access or attempts to overload the service will get an account closed.'],
  ['No warranty', 'We work hard to find great moments, but we can’t guarantee every clip will perform.']
];

const PRIVACY = [
  ['What we store', 'Your email, a securely hashed password, your plan, and the clip timestamps and titles we found for your links.'],
  ['What we don’t store', 'We never store your videos. Clips are cut when you download them and deleted from our servers right after.'],
  ['Payments', 'Payments are handled by Stripe. We never see or store your card details.'],
  ['Cookies', 'One essential cookie keeps you logged in. No ad trackers.'],
  ['Deleting your data', 'Email us and we delete your account and everything linked to it.']
];

const Legal = ({ kind }) => {
  const sections = kind === 'terms' ? TERMS : PRIVACY;
  return (
    <>
      <Nav />
      <main className="legal">
        <h1>{kind === 'terms' ? 'Terms of service' : 'Privacy'}</h1>
        {sections.map(([title, text]) => (
          <section key={title}>
            <h2>{title}</h2>
            <p>{text}</p>
          </section>
        ))}
        <p style={{ marginTop: 32 }}>ClipHeist is not affiliated with Rockstar Games, Take-Two Interactive or YouTube.</p>
      </main>
      <Footer />
    </>
  );
};

export default Legal;
