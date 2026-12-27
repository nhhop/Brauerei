import { render } from 'preact';
import '../styles.css';
import { installLinkRouting } from '../linkRouting';
import { ServerApp } from './ServerApp';

installLinkRouting();

render(<ServerApp />, document.getElementById('app')!);
