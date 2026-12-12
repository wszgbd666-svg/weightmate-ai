// Local entry so Gradle's bundle step does not have to resolve expo-router
// through the monorepo's hoisted node_modules with a relative path.
import 'expo-router/entry';
