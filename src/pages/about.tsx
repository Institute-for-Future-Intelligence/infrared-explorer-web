import { Link } from 'react-router-dom';
import { Camera, MessagesSquare, Ruler } from 'lucide-react';
import googlePlayBadge from '../assets/badge-google-play.svg';
import appStoreBadge from '../assets/badge-app-store.svg';
import { APP_STORE_URL, PLAY_STORE_URL, PRIVACY_URL, TERMS_URL } from '../utils/urls';

/*
 * About: what the product is, where to start, who makes it. It used to be the page ported from Telelab
 * — a dark backdrop with a lab watermark and nothing but the credits — which read as another site and
 * never said what Infrared Explorer does. Now it is a page of this site (light ground, the site's type
 * and tokens; `.about-*` in App.css): the product first, the two ways in (the Community, the app), then
 * the credits and the funding acknowledgment as before. "†" marks past contributors.
 */

const WHAT = [
  {
    icon: Camera,
    title: 'Record',
    text: 'Video, time-lapse and photo sets, captured with the Infrared Explorer app and uploaded to your account.',
  },
  {
    icon: Ruler,
    title: 'Measure',
    text: 'Put thermometers and rulers on any frame, plot temperature against time, fit a curve, or view the frame as a 3D surface.',
  },
  {
    icon: MessagesSquare,
    title: 'Ask and share',
    text: 'Ask the AI about a recording or have it write a lab report. Publish to the Community, or keep your work private.',
  },
];

// A name ending in "†" is a past contributor.
const TEAM: { role: string; names: string[] }[] = [
  { role: 'Software', names: ['Amos Decker †', 'Xiaotong Ding', 'Chenglu Li †', 'Charles Xie', 'Xiaoyan Zhang †'] },
  { role: 'Content', names: ['Rundong Jiang †', 'Charles Xie'] },
  { role: 'Research', names: ['Xudong Huang †', 'Shannon Sung', 'Charles Xie'] },
  { role: 'Support', names: ['Rundong Jiang †', 'Elena Sereiviene †'] },
];

const STORE_BADGE_HEIGHT = 40;

const About = () => (
  <div className="about-page">
    <section className="about-lede">
      <h1>A science lab built on a thermal camera</h1>
      <p>
        Infrared Explorer is for seeing heat and measuring it. Record with the mobile app and a thermal camera, then
        open the recording here: every frame keeps its temperatures, so you can measure anywhere in the picture long
        after the experiment is over.
      </p>
      <div className="about-actions">
        <Link className="about-primary" to="/community">
          Browse Community
        </Link>
        <a href={PLAY_STORE_URL} target="_blank" rel="noopener noreferrer">
          <img src={googlePlayBadge} alt="Get it on Google Play" height={STORE_BADGE_HEIGHT} />
        </a>
        <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
          <img src={appStoreBadge} alt="Download on the App Store" height={STORE_BADGE_HEIGHT} />
        </a>
      </div>
    </section>

    <section className="about-what">
      {WHAT.map(({ icon: Icon, title, text }) => (
        <div className="about-what-item" key={title}>
          <Icon size={22} strokeWidth={1.75} aria-hidden />
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
      ))}
    </section>

    <section className="about-team">
      <h2>Who makes it</h2>
      <p>
        Infrared Explorer is made by the{' '}
        <a href="https://intofuture.org" target="_blank" rel="noopener noreferrer">
          Institute for Future Intelligence
        </a>
        .
      </p>
      <div className="about-team-grid">
        {TEAM.map(({ role, names }) => (
          <div key={role}>
            <h3>{role}</h3>
            <ul>
              {names.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="about-note">† Past contributor</p>
      <p className="about-note">
        The National Science Foundation (NSF) of the United States generously provided funding for the research and
        development of this product through grant numbers 2054079 and 2131097. Any opinions, findings, and conclusions
        or recommendations expressed in this product, however, are those of the authors and do not necessarily reflect
        the views of NSF.
      </p>
    </section>

    <footer className="about-footer">
      <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
        Terms of Service
      </a>
      <span aria-hidden>·</span>
      <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
        Privacy Policy
      </a>
      <span aria-hidden>·</span>
      <span>&copy; {new Date().getFullYear()} Institute for Future Intelligence, Inc. All Rights Reserved.</span>
    </footer>
  </div>
);

export default About;
