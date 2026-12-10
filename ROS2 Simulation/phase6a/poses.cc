// World poses from Fortress, including static models moved by the scenario.
#include <ignition/transport/Node.hh>
#include <ignition/msgs/pose_v.pb.h>
#include <chrono>
#include <thread>
#include <cmath>
#include <fstream>
#include <iostream>
#include <iomanip>
void record(const ignition::msgs::Pose_V &msg) {
  static double previous=-1;
  const auto &stamp=msg.header().stamp();
  const double sim=stamp.sec()+1e-9*stamp.nsec();
  if(sim-previous<.095 && sim>=previous)return;
  previous=sim;
  for(const auto &p:msg.pose()){
    if(p.name()!="delivery_robot" && p.name()!="gallery_visitor")continue;
    const auto &q=p.orientation();
    double yaw=atan2(2*(q.w()*q.z()+q.x()*q.y()),1-2*(q.y()*q.y()+q.z()*q.z()));
    std::cout<<std::fixed<<std::setprecision(5)<<sim<<' '<<p.name()<<' '<<p.position().x()<<' '<<p.position().y()<<' '<<yaw<<' '<<p.position().z()<<'\n';
  }
}
int main(int argc,char**argv){
  if(argc!=3)return 2;
  ignition::transport::Node n;
  if(!n.Subscribe("/world/"+std::string(argv[1])+"/pose/info",record))return 3;
  while(!std::ifstream(argv[2]).good())std::this_thread::sleep_for(std::chrono::milliseconds(200));
}
