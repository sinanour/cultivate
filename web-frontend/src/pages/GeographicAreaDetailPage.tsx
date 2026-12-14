import { useParams } from 'react-router-dom';
import ContentLayout from '@cloudscape-design/components/content-layout';
import { GeographicAreaDetail } from '../components/features/GeographicAreaDetail';

export default function GeographicAreaDetailPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <ContentLayout>
      {/* Areas link to each other: start afresh for each, rather than on the page of the tables last shown */}
      <GeographicAreaDetail key={id} />
    </ContentLayout>
  );
}
