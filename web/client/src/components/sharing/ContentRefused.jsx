import Button from '../../ui/Button.jsx';

// The refusal page of one piece of content (plan 1.6 package 5, step 7): names nothing, differs from the role
// page (ui/NoAccess.jsx) and from "not found".
export default function ContentRefused({ title = 'Content' }) {
  return (
    <section className="card content-refused" data-content-refused>
      <h1>You do not have access to this</h1>
      <p>The owner of this {title.toLowerCase()} or an Admin can share it with you.</p>
      <Button href="#/home">Go to Home</Button>
    </section>
  );
}
