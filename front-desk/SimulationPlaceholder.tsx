export const simulationHeight = 'min(65vh, 680px)';

export default function SimulationPlaceholder({ message = 'Loading MuJoCo…' }: { message?: string }) {
  return (
    <div className="ops-empty text-muted" role="status"
      style={{ height: simulationHeight, minHeight: 320, display: 'grid', placeItems: 'center', overflowWrap: 'anywhere' }}>
      {message}
    </div>
  );
}
