/** Settings › Admin › Environments (2.1.0, design f180): the tags pipelines wear, and their colours, everywhere. */
import { PageHead } from '../../components/settings/kit';
import { EnvironmentsAdmin } from '../../components/settings/Environments';

export default function Environments() {
  return (
    <>
      <PageHead title="Environments" lede="The tag a pipeline wears, and its colour, wherever it shows. Groups can add their own." />
      <EnvironmentsAdmin />
    </>
  );
}
