import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores(['public/mujoco/**', '.next-live-test/**', 'ROS2 Simulation/ws/build/**', 'ROS2 Simulation/ws/install/**', 'ROS2 Simulation/.browsers/**']),
]);
