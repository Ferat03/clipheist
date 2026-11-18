import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

import Footer from '../components/Footer.jsx';
import Icon from '../components/Icon.jsx';
import Nav from '../components/Nav.jsx';
import PricingTable from '../components/PricingTable.jsx';
import Showcase from '../components/Showcase.jsx';
import UrlForm from '../components/UrlForm.jsx';

const CHAT_BARS = [12, 18, 10, 22, 16, 14, 26, 20, 12, 30, 92, 100, 64, 28, 18, 22, 14, 20, 16, 12];
const REPLAY_BARS = [20, 24, 28, 26, 30, 34, 40, 52, 70, 88, 100, 84, 60, 44, 36, 30, 28, 26, 24, 22];

const FEATURES = [
  ['phone', 'Vertical in one tap', 'Every clip downloads as a 9:16 MP4 for TikTok, Shorts and Reels, or as the original 16:9.'],
  ['clock', 'Built for long streams', 'Up to 12 hours per video. An all-day stream comes back ranked in a couple of minutes.'],
  ['bolt', 'Ranked, not random', 'Each clip has a hype score, so you always know which one to post first.'],
  ['shield', 'Private by design', 'Nothing to upload, and we never store your video. Clips are cut on demand and sent straight to you.'],
  ['link', 'Any YouTube link', 'Videos, VODs, live replays and Shorts. Tuned for GTA, works on everything else.'],
  ['play', 'Preview before you post', 'Watch the exact moment in the browser on phone or desktop before downloading.']
];

const FAQ = [
  ['Do I have to upload anything?', 'No. Paste a YouTube link and that’s it. ClipHeist reads the signals around the video, so there’s nothing to upload or wait on.'],
  ['Is it only for GTA?', 'It’s tuned for GTA and roleplay streams (chases, heists, wasted moments), but it works on any YouTube video or stream VOD.'],
  ['How long does it take?', 'Regular videos take seconds. Long streams with chat replay take one to three minutes, even at 10+ hours. You see live progress the whole time.'],
  ['Can I clip a stream while it’s live?', 'Paste it as soon as the stream ends and YouTube publishes the VOD.'],
  ['What’s free?', 'Your first run. You see the top three clips from your own video before you pay anything.'],
  ['Do you keep my videos?', 'No. We keep clip timestamps and titles so you can come back to them. Video files are cut when you download and deleted right after.'],
  ['Can I cancel Pro?', 'Anytime. You keep Pro until the end of the month you paid for.'],
  ['What if it doesn’t work for me?', 'Email us within 7 days of buying and we refund every cent.']
];

const Landing = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(null);

  const start = async (url) => {
    if (!user) {
      navigate(`/signup?url=${encodeURIComponent(url)}`);
      return;
    }
    setIsBusy(true);
    setError(null);
    try {
      const { job } = await api('/jobs', { method: 'POST', body: { url } });
      navigate(`/app/clips/${job.id}`);
    } catch (err) {
      if (err.code === 'upgrade') navigate('/pricing');
      else setError(err.message);
      setIsBusy(false);
    }
  };

  return (
    <>
      <Nav />
      <main>
        <section className="hero">
          <div className="container">
            <Link to="/signup" className="pill">
              <span className="pill-tag">NEW</span>
              Ready for GTA VI launch season
            </Link>
            <h1 className="headline">
              <span>Ten-hour stream.</span>
              <span className="accent">Best clips in minutes.</span>
            </h1>
            <p className="lead">
              Paste a YouTube link. ClipHeist reads the chat, the replays and the reactions, then hands you ranked clips ready to post. No
              upload, no scrubbing.
            </p>
            <div className="hero-form">
              <UrlForm onSubmit={start} isBusy={isBusy} error={error} cta="Find clips" />
              <div className="hero-notes">
                <span>First run free</span>
                <span>No card needed</span>
                <span>Streams up to 12 hours</span>
              </div>
            </div>
            <div id="demo">
              <Showcase />
              <p className="faint" style={{ marginTop: 14, fontSize: 13 }}>
                Real output for a public 11-hour GTA stream. Click a number on the graph or play any clip.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="how">
          <div className="container">
            <div className="section-head">
              <h2 className="section-title">Your audience already marked the clips.</h2>
              <p className="lead">ClipHeist reads the three signals viewers leave behind and finds where they all spike together.</p>
            </div>
            <div className="signal-grid">
              <div className="signal">
                <div className="signal-viz" aria-hidden="true">
                  {CHAT_BARS.map((height, index) => (
                    <span key={index} className={`bar${height > 60 ? ' is-hot' : ''}`} style={{ height: `${height}%` }} />
                  ))}
                </div>
                <h3>Chat explodes</h3>
                <p>Message rate every second, with extra weight for “NO WAY”, “clip it” and paid messages.</p>
              </div>
              <div className="signal">
                <div className="signal-viz" aria-hidden="true">
                  {REPLAY_BARS.map((height, index) => (
                    <span key={index} className={`bar${height > 80 ? ' is-hot' : ''}`} style={{ height: `${height}%` }} />
                  ))}
                </div>
                <h3>Viewers rewind</h3>
                <p>YouTube’s most-replayed graph shows the exact seconds people watched twice.</p>
              </div>
              <div className="signal">
                <div className="signal-viz words" aria-hidden="true">
                  <span>okay so we pull up</span>
                  <mark>no way</mark>
                  <span>he’s right</span>
                  <span>behind</span>
                  <mark>five stars</mark>
                  <span>go go</span>
                  <mark>WASTED</mark>
                  <span>[laughter]</span>
                </div>
                <h3>The voice reacts</h3>
                <p>Captions are scanned for reactions that make clips travel: crashes, heists, five-star chases.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="section-tight">
          <div className="container">
            <div className="compare">
              <div className="compare-card">
                <span className="kicker">Scrubbing by hand</span>
                <span className="big">~3 hours</span>
                <p>To watch back a 10-hour VOD at 3× speed, note timestamps and cut each moment.</p>
              </div>
              <div className="compare-card is-us">
                <span className="kicker accent">With ClipHeist</span>
                <span className="big">~2 min</span>
                <p>Paste the link. Get up to 20 ranked clips with titles, previews and vertical exports.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="container">
            <div className="section-head">
              <h2 className="section-title">Everything you need to post faster.</h2>
            </div>
            <div className="feature-list">
              {FEATURES.map(([icon, title, text]) => (
                <div key={title} className="feature-item">
                  <h3>
                    <Icon name={icon} size={18} />
                    {title}
                  </h3>
                  <p>{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <hr className="divider" />

        <section className="section" id="pricing">
          <div className="container">
            <div className="section-head">
              <h2 className="section-title">One good clip pays for the month.</h2>
              <p className="lead">Start with a free run on your own video. Upgrade when you see what it finds.</p>
            </div>
            <PricingTable />
          </div>
        </section>

        <hr className="divider" />

        <section className="section" id="faq">
          <div className="container">
            <div className="section-head">
              <h2 className="section-title">Questions</h2>
            </div>
            <div className="faq">
              {FAQ.map(([question, answer]) => (
                <details key={question}>
                  <summary>
                    {question}
                    <Icon name="plus" size={18} />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="final">
          <div className="container">
            <h2 className="section-title">
              Your next viral clip
              <br />
              <span className="accent">is already in your VOD.</span>
            </h2>
            <p className="lead center" style={{ marginTop: 20, maxWidth: 460 }}>
              Paste a link and see your top three clips free.
            </p>
            <div className="hero-form" style={{ marginTop: 32 }}>
              <UrlForm onSubmit={start} isBusy={isBusy} cta="Find clips" />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
};

export default Landing;
