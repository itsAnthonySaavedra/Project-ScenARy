import React from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import AdminActivityFeed from './AdminActivityFeed';
import PropTypes from 'prop-types';
import styles from './Layout.module.css';
import { ActiveLandmarkProvider } from '../../context/ActiveLandmarkContext';
import { CuratorSetupProvider } from '../../context/CuratorSetupContext';
import CuratorSetupGate from './CuratorSetupGate';

const LayoutContent = ({ role }) => {
    return (
        <div className={styles.dashboardContainer}>
            {role !== "3d-modeler" && <Sidebar role={role} />}
            <main className={role === "3d-modeler" ? styles.modelerContent : styles.mainContent}>
                <Header />
                {role === 'admin' && <AdminActivityFeed />}
                {role === 'institution' ? (
                    <CuratorSetupGate><Outlet /></CuratorSetupGate>
                ) : <Outlet />}
            </main>
        </div>
    );
};

const Layout = ({ role }) => {
    if (role !== 'institution') return <LayoutContent role={role} />;
    return (
        <ActiveLandmarkProvider>
            <CuratorSetupProvider>
                <LayoutContent role={role} />
            </CuratorSetupProvider>
        </ActiveLandmarkProvider>
    );
};

LayoutContent.propTypes = {
    role: PropTypes.oneOf(['admin', 'institution', '3d-modeler']).isRequired,
};

Layout.propTypes = {
    role: PropTypes.oneOf(['admin', 'institution', '3d-modeler']).isRequired,
};

export default Layout;
