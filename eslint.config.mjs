import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores([
    '.mehmaan/**', 'brain/artifacts/**', '.github/modernize/.runtime/**', '.next-live-test/**',
    'public/mujoco/**', 'ROS2 Simulation/ws/build/**', 'ROS2 Simulation/ws/install/**', 'ROS2 Simulation/.browsers/**',
  ]),
]);
