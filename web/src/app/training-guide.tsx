import Image from "next/image";

const stages = [
  {
    title: "Choose your area of interest",
    text: "Tell the studio whether you are interested in nails, semi-permanent eyebrows, professional makeup or eyelashes. Ask which training options are currently available and whether the course suits your experience.",
  },
  {
    title: "Discuss the course",
    text: "The studio confirms the course content, learning outcomes, duration, dates, fees and any entry requirements with you. Ask what tools or materials to bring and whether a completion certificate is included.",
  },
  {
    title: "Confirm your enrolment",
    text: "Once you have agreed on the details, follow the studio’s payment instructions. Enrolment is confirmed by the owner. The final payment is due seven days before the scheduled training date.",
  },
  {
    title: "Attend and learn",
    text: "Attend the in-person session on the agreed date. Your instructor will explain the session plan and the practical work for your chosen course. Ask questions about techniques, preparation and aftercare as you learn.",
  },
];

export function TrainingGuide() {
  return (
    <div className="training-guide">
      <div className="training-intro">
        <div>
          <h2>Learning at the studio</h2>
          <p>Start with the beauty service you want to learn. Training arrangements vary by course, so the studio discusses the details with each learner before enrolment.</p>
          <a className="button" href="#training-enquiry">Enquire about training</a>
        </div>
        <figure className="training-visual">
          <div className="detail-image">
            <Image src="/beauty/37377913.jpg" alt="Makeup brushes and beauty tools arranged on a table" fill sizes="(max-width: 700px) 90vw, 45vw" />
          </div>
          <figcaption>Illustrative beauty tools. Course materials are confirmed individually.</figcaption>
        </figure>
      </div>
      <section aria-labelledby="training-process">
        <h2 id="training-process">How training works</h2>
        <ol className="training-stages">
          {stages.map((stage, index) => (
            <li key={stage.title}>
              <span className="training-stage-number" aria-hidden="true">0{index + 1}</span>
              <div><h3>{stage.title}</h3><p>{stage.text}</p></div>
            </li>
          ))}
        </ol>
      </section>
      <section className="training-payment">
        <h2>Payment and cancellation</h2>
        <p>If the required final payment is outstanding after the seven-day deadline, the enrolment is cancelled immediately without a grace period. The place is released and both the learner and studio owner are notified.</p>
      </section>
    </div>
  );
}
