import { Link } from 'react-router-dom';
import OutingStationLogo from '../assets/OutingStation.png';

export default function PublicNavbar() {
  return (
    <nav className="bg-white border-b border-gray-200 sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2">
            <img src={OutingStationLogo} alt="OutingStation" className="h-10 w-auto" />
          </Link>

          {/* Event Management Badge */}
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-cyan-50 text-cyan-700 rounded-full text-sm font-medium">
              📊 Event Management
            </span>
          </div>
        </div>
      </div>
    </nav>
  );
}