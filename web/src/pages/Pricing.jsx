import Footer from '../components/Footer.jsx';
import Nav from '../components/Nav.jsx';
import PricingTable from '../components/PricingTable.jsx';

const Pricing = () => (
  <>
    <Nav />
    <main className="section" style={{ paddingTop: 80 }}>
      <div className="container">
        <div className="section-head">
          <h1 className="section-title">Pick how much you clip.</h1>
          <p className="lead">Every plan unlocks all clips plus MP4 and vertical downloads. Lifetime is the last time you pay.</p>
        </div>
        <PricingTable />
      </div>
    </main>
    <Footer />
  </>
);

export default Pricing;
