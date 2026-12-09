// Floor-local pedestrian traffic. Only hotel extras receive pose commands.
#include <array>
#include <algorithm>
#include <cmath>
#include <sstream>
#include <mutex>
#include <ignition/gazebo/Model.hh>
#include <ignition/gazebo/System.hh>
#include <ignition/gazebo/Util.hh>
#include <ignition/gazebo/components/Model.hh>
#include <ignition/gazebo/components/Name.hh>
#include <ignition/plugin/Register.hh>
#include <ignition/transport/Node.hh>
#include <ignition/msgs/stringmsg.pb.h>

namespace sim = ignition::gazebo;
namespace comp = sim::components;
class GalleryActivity final : public sim::System, public sim::ISystemPreUpdate {
  ignition::transport::Node node;
  ignition::transport::Node::Publisher publisher = node.Advertise<ignition::msgs::StringMsg>("/hotel/people");
  std::mutex mutex;
  std::string pending,previous;
  double crossX=0,crossY=0,start=-1;
  void request(const ignition::msgs::StringMsg &msg){
    std::istringstream input(msg.data());std::string mission;double x,y;
    if(!(input>>mission>>x>>y))return;
    std::lock_guard<std::mutex> lock(mutex);
    if(mission==previous)return;
    previous=pending=mission;crossX=x;crossY=y;start=-1;
  }
  public: GalleryActivity(){node.Subscribe("/hotel/encounter",&GalleryActivity::request,this);}
  private: struct Walker {
    const char *name;
    double x1,y1,x2,y2,speed,pause,wait;
    bool back=false;
    sim::Entity entity=sim::kNullEntity;
  };
  std::array<Walker,2> people{{{"gallery_guest",8.0,6.13,8.0,7.46,.54,9.,3.},
                                {"service_cart",10.4,7.37,12.65,7.37,.31,13.,7.}}};
  sim::Entity robot=sim::kNullEntity;
  double last=-1;
  public: void PreUpdate(const sim::UpdateInfo &info,sim::EntityComponentManager &ecm) override {
    const double now=std::chrono::duration<double>(info.simTime).count();
    if(info.paused || (now>=last && now-last<.12)) return;
    const double dt=std::clamp(now-last,0.,.15); last=now;
    auto lookup=[&](const char *name){return ecm.EntityByComponents(comp::Model(),comp::Name(name));};
    if(robot==sim::kNullEntity)robot=lookup("delivery_robot");
    if(robot==sim::kNullEntity)return;
    const auto rp=sim::worldPose(robot,ecm).Pos();
    std::ostringstream stream;stream<<"[";bool comma=false;
    for(auto &w:people){
      if(w.entity==sim::kNullEntity)w.entity=lookup(w.name);
      if(w.entity==sim::kNullEntity)continue;
      auto pose=sim::worldPose(w.entity,ecm);
      double x=pose.Pos().X(),y=pose.Pos().Y();
      double dx=(w.back?w.x1:w.x2)-x,dy=(w.back?w.y1:w.y2)-y,dist=std::hypot(dx,dy);
      double heading=pose.Rot().Yaw();bool walk=false;
      std::lock_guard<std::mutex> lock(mutex);
      if(&w==&people[0] && !pending.empty() && (start>=0 ||
          (crossX-rp.X()<1.65 && crossX-rp.X()>.85 && std::abs(rp.Y()-crossY)<.6))){
        if(start<0)start=now;
        const double age=now-start;
        const double offset=age<2?-.64+.32*age:std::min(.68,(std::max(0.,age-5.))*.34);
        double ny=crossY+offset;
        // Allow retreat; never move the pedestrian into the robot.
        const double gap=std::hypot(crossX-rp.X(),ny-rp.Y());
        if(gap>.55 || gap>=std::hypot(x-rp.X(),y-rp.Y()))
          sim::Model(w.entity).SetWorldPoseCmd(ecm,{crossX,ny,0,0,0,1.5708});
        walk=std::abs(ny-y)>.005;
        if(age>8 && std::hypot(w.x1-rp.X(),w.y1-rp.Y())>1.1){
          sim::Model(w.entity).SetWorldPoseCmd(ecm,{w.x1,w.y1,0,0,0,1.5708});
          pending.clear();w.wait=w.pause;w.back=false;
        }
      }else if(w.wait>0)w.wait-=dt;
      else if(dist<.018){w.back=!w.back;w.wait=w.pause+2.5*std::sin(now);}
      else{
        double step=std::min(dt*w.speed,dist);
        double nx=x+step*dx/dist,ny=y+step*dy/dist;
        double clearance=std::hypot(nx-rp.X(),ny-rp.Y());
        if(clearance>1.05 || clearance>=std::hypot(x-rp.X(),y-rp.Y())){
          walk=true; heading=std::atan2(dy,dx);
          sim::Model(w.entity).SetWorldPoseCmd(ecm,{nx,ny,0,0,0,heading});
        }
      }
      if(comma)stream<<",";
      comma=true;
      stream<<"[\""<<w.name<<"\","<<x<<","<<y<<","<<pose.Rot().Yaw()<<","<<(walk?1:0)<<"]";
    }
    stream<<"]";ignition::msgs::StringMsg msg;msg.set_data(stream.str());publisher.Publish(msg);
  }
};
IGNITION_ADD_PLUGIN(GalleryActivity,sim::System,GalleryActivity::ISystemPreUpdate)
