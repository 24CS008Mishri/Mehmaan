import styles from './landing.module.css';
import { Icon } from './Icon';

export function BrandMark() {
  return <span className={styles.mark} aria-hidden="true">M</span>;
}

export function UnderstandIllustration() {
  return <div className={styles.understand}>
    <div className={styles.signal}>
      <span className={styles.micNode}><Icon name="mic" /></span>
      <span className={styles.brandNode}><BrandMark /></span>
      <span className={styles.checkNode}><Icon name="check" /></span>
    </div>
    <div className={styles.guestCard}>
      <span className={styles.roomNode}><Icon name="room" /></span>
      <span><strong>Room 104</strong><span>Two coffees, please.</span><small>Request understood</small></span>
    </div>
  </div>;
}

export function OrchestrateIllustration() {
  return <div className={styles.orchestrate}>
    <div className={styles.requestSheet}>
      <span className={styles.sheetLabel}>Service desk</span>
      <strong>New service request</strong>
      <span>Room 106 · Fresh towels</span>
      <span className={styles.sheetDepartment}>Housekeeping</span>
      <span className={styles.sheetLines} />
    </div>
    <div className={styles.handoff}><BrandMark /></div>
    <div className={styles.workerCard}>
      <strong>Assigned to Worker 2</strong>
      <span>Voice notification sent</span>
      <span className={styles.sheetLines} />
      <span className={styles.statusDot}><Icon name="check" /></span>
    </div>
  </div>;
}

export function DeliverIllustration() {
  return <div className={styles.deliver}>
    <div className={styles.floorPlan}>
      <span className={styles.sheetLabel}>Ground floor</span>
      <div className={styles.rooms}>
        {Array.from({ length: 20 }, (_, index) => (
          <span key={index} className={index === 10 ? styles.destination : undefined}>{index === 10 && '104'}</span>
        ))}
      </div>
    </div>
    <div className={styles.deliveryRoute}><BrandMark /></div>
    <div className={styles.deliveryCard}>
      <Icon name="robot" />
      <span><strong>Robot 1 · Room 104</strong><small>Delivery completed</small></span>
      <span className={styles.statusDot}><Icon name="check" /></span>
    </div>
  </div>;
}
